// Independent CRUD controller for the movies Firestore collection.
// This file intentionally contains its own CRUD logic; no baseController is required.
const db = require("../configuration/firebaseconfig");

const COLLECTION = "movies";
const ID_FIELD = "movieId";
const FIELDS = ["title", "description", "releaseYear", "genreIds", "directorIds", "duration", "rating", "receivedOscar", "posterURL"];
// Fields that hold the id of a record in another collection (Firestore has no foreign keys)
const REFERENCES = {"genreIds": "genres", "directorIds": "directors"};
// Collections that must no longer point to a record before it can be deleted
const DEPENDENTS = [{"collection": "movieActors", "field": "movieId"}, {"collection": "reviews", "field": "movieId"}];
const collectionRef = () => db.collection(COLLECTION);

function normalize(doc) {
  const data = doc.data();
  return {
    ...data,
    id: doc.id,
    genreIds: data.genreIds ?? (data.genreId ? [data.genreId] : []),
    directorIds: data.directorIds ?? (data.directorId ? [data.directorId] : []),
    ...(!data[ID_FIELD] ? { [ID_FIELD]: doc.id } : {}),
    // movies saved by the first version of the website used capitalised field names
    releaseYear: data.releaseYear ?? data.ReleaseYear,
    receivedOscar: data.receivedOscar ?? data.ReceivedOscar ?? false,
    description: data.description ?? data.Description ?? "",
    posterURL: data.posterURL ?? data.ImageUrl ?? "",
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
    picked[field] = source[field];
  }
  // accept one id or a list (genreId / directorId still work)
  for (const [list, single] of [["genreIds", "genreId"], ["directorIds", "directorId"]]) {
    const value = source[list] ?? source[single];
    if (value !== undefined) picked[list] = [...new Set([].concat(value).map((v) => String(v ?? "").trim()).filter(Boolean))];
  }
  return picked;
}

// Firestore does not enforce foreign keys, so we check that referenced ids exist.
async function checkReferences(body) {
  for (const [field, target] of Object.entries(REFERENCES)) {
    if (body[field] === undefined) continue;
    for (const id of body[field]) {
      const found = await db.collection(target).doc(id).get();
      if (!found.exists) return `${field} "${id}" does not exist in ${target}`;
    }
  }
  return null;
}

async function isStillUsed(collectionName, field, id) {
  const result = await db.collection(collectionName).where(field, "==", id).limit(1).get();
  return !result.empty;
}

// null / "" -> null, a number inside the range -> that number, anything else -> undefined (invalid)
function optionalNumber(value, min, max) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : undefined;
}

// true / false / "true" / "false" -> boolean, anything else -> undefined (invalid)
function parseBoolean(value) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function validateCreate(body) {
  if (!String(body.title || "").trim()) return "title is required";
  const year = Number(body.releaseYear);
  if (body.releaseYear === undefined || !Number.isInteger(year) || year < 1888) {
    return "a valid releaseYear is required";
  }
  if (!body.genreIds?.length) return "genreIds is required";
  if (!body.directorIds?.length) return "directorIds is required";

  body.title = String(body.title).trim();
  body.releaseYear = year;
  body.description = String(body.description ?? "").trim();
  body.posterURL = String(body.posterURL ?? "").trim();

  body.duration = optionalNumber(body.duration, 1, 1000);
  if (body.duration === undefined) return "duration must be between 1 and 1000 minutes";
  body.rating = optionalNumber(body.rating, 0, 10);
  if (body.rating === undefined) return "rating must be between 0 and 10";
  body.receivedOscar = parseBoolean(body.receivedOscar ?? false);
  if (body.receivedOscar === undefined) return "receivedOscar must be true or false";
  return null;
}

function validateUpdate(body) {
  if (body.title !== undefined) {
    if (!String(body.title).trim()) return "title cannot be empty";
    body.title = String(body.title).trim();
  }
  if (body.releaseYear !== undefined) {
    const year = Number(body.releaseYear);
    if (!Number.isInteger(year) || year < 1888) return "a valid releaseYear is required";
    body.releaseYear = year;
  }
  if (body.genreIds !== undefined && !body.genreIds.length) return "genreIds cannot be empty";
  if (body.directorIds !== undefined && !body.directorIds.length) return "directorIds cannot be empty";
  if (body.description !== undefined) body.description = String(body.description).trim();
  if (body.posterURL !== undefined) body.posterURL = String(body.posterURL).trim();
  if (body.duration !== undefined) {
    body.duration = optionalNumber(body.duration, 1, 1000);
    if (body.duration === undefined) return "duration must be between 1 and 1000 minutes";
  }
  if (body.rating !== undefined) {
    body.rating = optionalNumber(body.rating, 0, 10);
    if (body.rating === undefined) return "rating must be between 0 and 10";
  }
  if (body.receivedOscar !== undefined) {
    body.receivedOscar = parseBoolean(body.receivedOscar);
    if (body.receivedOscar === undefined) return "receivedOscar must be true or false";
  }
  return null;
}

async function getAllMovies(_req, res, next) {
  try {
    const snapshot = await collectionRef().get();
    return res.json(snapshot.docs.map(normalize));
  } catch (error) { return next(error); }
}

async function getMovieById(req, res, next) {
  try {
    const doc = await findDocument(req.params.id);
    if (!doc) return res.status(404).json({ message: `${COLLECTION} record not found` });
    return res.json(normalize(doc));
  } catch (error) { return next(error); }
}

async function createMovie(req, res, next) {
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

async function updateMovie(req, res, next) {
  try {
    const existing = await findDocument(req.params.id);
    if (!existing) return res.status(404).json({ message: `${COLLECTION} record not found` });

    const body = pickFields(req.body || {});
    if (Object.keys(body).length === 0) {
      return res.status(400).json({ message: "Provide at least one field to update" });
    }
    const validationError = validateUpdate(body) || (await checkReferences(body));
    if (validationError) return res.status(400).json({ message: validationError });

    if (body.genreIds) body.genreId = null; // clear the old single fields
    if (body.directorIds) body.directorId = null;
    await existing.ref.set(body, { merge: true });
    const updated = await existing.ref.get();
    return res.json({
      message: `${COLLECTION} record updated successfully`,
      data: normalize(updated),
    });
  } catch (error) { return next(error); }
}

async function deleteMovie(req, res, next) {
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

module.exports = { getAllMovies, getMovieById, createMovie, updateMovie, deleteMovie };
