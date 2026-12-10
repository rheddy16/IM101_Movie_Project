// Independent CRUD controller for the movieActors Firestore collection.
// This file intentionally contains its own CRUD logic; no baseController is required.
const db = require("../configuration/firebaseconfig");

const COLLECTION = "movieActors";
const ID_FIELD = "movieActorId";
const FIELDS = ["movieId", "actorId", "characterName"];
// Fields that hold the id of a record in another collection (Firestore has no foreign keys)
const REFERENCES = {"movieId": "movies", "actorId": "actors"};
// Collections that must no longer point to a record before it can be deleted
const DEPENDENTS = [];
const collectionRef = () => db.collection(COLLECTION);

function normalize(doc) {
  const data = doc.data();
  return {
    ...data,
    id: doc.id,
    ...(!data[ID_FIELD] ? { [ID_FIELD]: doc.id } : {}),
  };
}

async function findDocument(id) {
  const direct = await collectionRef().doc(id).get();
  if (direct.exists) return direct;
  const result = await collectionRef().where(ID_FIELD, "==", id).limit(1).get();
  if (!result.empty) return result.docs[0];
  return null;
}

// Gives 1, 2, 3... separately for each collection.
// The website uses the same `counters` collection, so both keep numbering together.
async function nextDocumentId() {
  const counterRef = db.collection("counters").doc(COLLECTION);
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(counterRef);
    const next = (snap.exists ? snap.data().last : 0) + 1;
    transaction.set(counterRef, { last: next });
    return String(next);
  });
}

// Keep only the known fields (reference ids are always stored as strings)
function pickFields(source) {
  const picked = {};
  for (const field of FIELDS) {
    if (source[field] === undefined) continue;
    picked[field] = field in REFERENCES ? String(source[field]).trim() : source[field];
  }
  return picked;
}

// Firestore does not enforce foreign keys, so we check that referenced ids exist.
async function checkReferences(body) {
  for (const [field, target] of Object.entries(REFERENCES)) {
    if (body[field] === undefined) continue;
    const found = await db.collection(target).doc(body[field]).get();
    if (!found.exists) return `${field} "${body[field]}" does not exist in ${target}`;
  }
  return null;
}

async function isStillUsed(collectionName, field, id) {
  const result = await db.collection(collectionName).where(field, "==", id).limit(1).get();
  return !result.empty;
}

function validateCreate(body) {
  if (!String(body.movieId || "").trim()) return "movieId is required";
  if (!String(body.actorId || "").trim()) return "actorId is required";
  if (!String(body.characterName || "").trim()) return "characterName is required";
  body.characterName = String(body.characterName).trim();
  return null;
}

function validateUpdate(body) {
  if (body.movieId !== undefined && !String(body.movieId).trim()) return "movieId cannot be empty";
  if (body.actorId !== undefined && !String(body.actorId).trim()) return "actorId cannot be empty";
  if (body.characterName !== undefined) {
    if (!String(body.characterName).trim()) return "characterName cannot be empty";
    body.characterName = String(body.characterName).trim();
  }
  return null;
}

async function getAll(_req, res, next) {
  try {
    const snapshot = await collectionRef().get();
    return res.json(snapshot.docs.map(normalize));
  } catch (error) { return next(error); }
}

async function getById(req, res, next) {
  try {
    const doc = await findDocument(req.params.id);
    if (!doc) return res.status(404).json({ message: `${COLLECTION} record not found` });
    return res.json(normalize(doc));
  } catch (error) { return next(error); }
}

async function create(req, res, next) {
  try {
    const body = pickFields(req.body || {});
    const validationError = validateCreate(body) || (await checkReferences(body));
    if (validationError) return res.status(400).json({ message: validationError });

    const id = await nextDocumentId();
    const record = { [ID_FIELD]: id, ...body };

    await collectionRef().doc(id).set(record);
    const created = await collectionRef().doc(id).get();
    return res.status(201).json({
      message: `${COLLECTION} record created successfully`,
      data: normalize(created),
    });
  } catch (error) { return next(error); }
}

async function update(req, res, next) {
  try {
    const existing = await findDocument(req.params.id);
    if (!existing) return res.status(404).json({ message: `${COLLECTION} record not found` });

    const body = pickFields(req.body || {});
    if (Object.keys(body).length === 0) {
      return res.status(400).json({ message: "Provide at least one field to update" });
    }
    const validationError = validateUpdate(body) || (await checkReferences(body));
    if (validationError) return res.status(400).json({ message: validationError });

    await existing.ref.set(body, { merge: true });
    const updated = await existing.ref.get();
    return res.json({
      message: `${COLLECTION} record updated successfully`,
      data: normalize(updated),
    });
  } catch (error) { return next(error); }
}

async function remove(req, res, next) {
  try {
    const existing = await findDocument(req.params.id);
    if (!existing) return res.status(404).json({ message: `${COLLECTION} record not found` });

    for (const dependent of DEPENDENTS) {
      if (await isStillUsed(dependent.collection, dependent.field, existing.id)) {
        return res.status(409).json({ message: `Cannot delete: still used by ${dependent.collection}` });
      }
    }
    await existing.ref.delete();
    return res.json({
      message: `${COLLECTION} record deleted successfully`,
      data: normalize(existing),
    });
  } catch (error) { return next(error); }
}

module.exports = { getAll, getById, create, update, remove };
