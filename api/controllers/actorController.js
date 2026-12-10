// Independent CRUD controller for the actors Firestore collection.
// This file intentionally contains its own CRUD logic; no baseController is required.
const db = require("../configuration/firebaseconfig");

const COLLECTION = "actors";
const ID_FIELD = "actorId";
const FIELDS = ["firstName", "lastName", "nationality", "birthyear"];
// Fields that hold the id of a record in another collection (Firestore has no foreign keys)
const REFERENCES = {};
// Collections that must no longer point to a record before it can be deleted
const DEPENDENTS = [{"collection": "movieActors", "field": "actorId"}];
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

// Same as nextDocumentId() above, but for the movieActors link records
async function nextLinkId() {
  const counterRef = db.collection("counters").doc("movieActors");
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

// Returns null for "no value", the year when valid, or undefined when invalid
function parseBirthyear(value) {
  if (value === null || value === "") return null;
  const year = Number(value);
  return Number.isInteger(year) && year >= 1800 && year <= new Date().getFullYear() ? year : undefined;
}

function validateCreate(body) {
  if (!String(body.firstName || "").trim() || !String(body.lastName || "").trim()) {
    return "firstName and lastName are required";
  }
  body.firstName = String(body.firstName).trim();
  body.lastName = String(body.lastName).trim();
  body.nationality = String(body.nationality ?? "").trim();
  body.birthyear = parseBirthyear(body.birthyear ?? null);
  if (body.birthyear === undefined) return "birthyear must be a valid year";
  return null;
}

function validateUpdate(body) {
  if (body.firstName !== undefined) {
    if (!String(body.firstName).trim()) return "firstName cannot be empty";
    body.firstName = String(body.firstName).trim();
  }
  if (body.lastName !== undefined) {
    if (!String(body.lastName).trim()) return "lastName cannot be empty";
    body.lastName = String(body.lastName).trim();
  }
  if (body.nationality !== undefined) body.nationality = String(body.nationality).trim();
  if (body.birthyear !== undefined) {
    body.birthyear = parseBirthyear(body.birthyear);
    if (body.birthyear === undefined) return "birthyear must be a valid year";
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

    // Optional: movieId attaches the new record to an existing movie
    const movieId = String(req.body?.movieId ?? "").trim();
    const characterName = String(req.body?.characterName ?? "").trim();
    if (movieId && !characterName) {
      return res.status(400).json({ message: "characterName is required when movieId is given" });
    }
    if (!movieId && characterName) {
      return res.status(400).json({ message: "movieId is required when characterName is given" });
    }
    const movieRef = movieId ? db.collection("movies").doc(movieId) : null;
    if (movieRef && !(await movieRef.get()).exists) {
      return res.status(400).json({ message: `movieId "${movieId}" does not exist in movies` });
    }

    const id = await nextDocumentId();
    const record = { [ID_FIELD]: id, ...body };

    // A batch saves everything together, or nothing at all
    const batch = db.batch();
    batch.set(collectionRef().doc(id), record);

    let link = null;
    if (movieId) {
      const linkId = await nextLinkId();
      link = { movieActorId: linkId, movieId, actorId: id, characterName };
      batch.set(db.collection("movieActors").doc(linkId), link);
    }

    await batch.commit();

    const created = await collectionRef().doc(id).get();
    return res.status(201).json({
      message: `${COLLECTION} record created successfully`,
      data: normalize(created),
      ...(link && { movieActor: link }),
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
