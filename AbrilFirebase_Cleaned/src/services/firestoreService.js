
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  where
} from "firebase/firestore";

import { db } from "../configuration/config";

const COUNTERS_COLLECTION = "counters";

// Sequential ID prefixes for every applicable collection.
const COLLECTION_PREFIXES = {
  movies: "movie",
  genres: "genre",
  directors: "director",
  actors: "actor",
  reviews: "review",
  movieActors: "movieActor"
};

function getCollectionPrefix(collectionName) {
  const prefix = COLLECTION_PREFIXES[collectionName];

  if (!prefix) {
    throw new Error(
      `Sequential IDs are not configured for the "${collectionName}" collection.`
    );
  }

  return prefix;
}

/**
 * Creates a document with a persistent sequential ID.
 * The counter is never recalculated or decreased after deletion.
 */
export async function createRecordWithSequentialId(
  collectionName,
  idField,
  data,
  uid
) {
  if (!uid) {
    throw new Error("You must be signed in to create a record.");
  }

  if (!idField) {
    throw new Error("An ID field is required.");
  }

  const prefix = getCollectionPrefix(collectionName);

  const counterRef = doc(
    db,
    COUNTERS_COLLECTION,
    collectionName
  );

  return runTransaction(db, async (transaction) => {

    // STEP 1: Read the persistent counter.
    const counterSnapshot = await transaction.get(counterRef);

    const lastNumber = counterSnapshot.exists()
      ? counterSnapshot.data().lastNumber
      : 0;

    if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) {
      throw new Error(
        `The ${collectionName} counter is invalid. Check ${COUNTERS_COLLECTION}/${collectionName} in Firestore.`
      );
    }

    // STEP 2: Generate the next sequential ID.
    const nextNumber = lastNumber + 1;

    if (!Number.isSafeInteger(nextNumber)) {
      throw new Error(
        `The ${collectionName} ID counter has reached its limit.`
      );
    }

    const newId = `${prefix}${nextNumber}`;

    // STEP 3: Reference the actual Firestore document.
    const newDocumentRef = doc(
      db,
      collectionName,
      newId
    );

    // STEP 4: Prevent overwriting an existing document.
    const existingDocument = await transaction.get(
      newDocumentRef
    );

    if (existingDocument.exists()) {
      throw new Error(
        `Cannot create ${newId} because that document already exists. Check the ${collectionName} counter before trying again.`
      );
    }

    // STEP 5: Store the custom ID inside the document.
    const record = {
      ...data,
      [idField]: newId,
      userId: uid
    };

    // STEP 6: Save the counter and record atomically.
    transaction.set(counterRef, {
      lastNumber: nextNumber
    });

    transaction.set(newDocumentRef, record);

    return {
      id: newId,
      record
    };
  });
}

/**
 * Retrieves records belonging to the authenticated user.
 */
export async function getOwnedRecords(collectionName, uid) {
  if (!uid) {
    throw new Error(
      "You must be signed in to load these records."
    );
  }

  const recordsQuery = query(
    collection(db, collectionName),
    where("userId", "==", uid)
  );

  const snapshot = await getDocs(recordsQuery);

  return snapshot.docs.map((documentSnapshot) => ({
    ...documentSnapshot.data(),
    id: documentSnapshot.id
  }));
}

/**
 * Creates a new record or updates an existing record.
 * Updating never generates a new ID.
 */
export async function saveRecord(
  collectionName,
  idField,
  data,
  uid,
  editingId = null
) {
  // CREATE
  if (!editingId) {
    return createRecordWithSequentialId(
      collectionName,
      idField,
      data,
      uid
    );
  }

  // UPDATE
  if (!uid) {
    throw new Error(
      "You must be signed in to update a record."
    );
  }

  const recordRef = doc(
    db,
    collectionName,
    editingId
  );

  await runTransaction(db, async (transaction) => {

    const snapshot = await transaction.get(recordRef);

    if (!snapshot.exists()) {
      throw new Error("This record no longer exists.");
    }

    if (snapshot.data().userId !== uid) {
      throw new Error(
        "You do not have permission to update this record."
      );
    }

    transaction.update(recordRef, {
      ...data,
      [idField]: editingId,
      userId: uid
    });

  });

  return {
    id: editingId,
    record: {
      ...data,
      [idField]: editingId,
      userId: uid
    }
  };
}

/**
 * Deletes a record without modifying its collection counter.
 */
export async function deleteRecord(
  collectionName,
  recordId,
  uid
) {
  if (!uid) {
    throw new Error(
      "You must be signed in to delete a record."
    );
  }

  const recordRef = doc(
    db,
    collectionName,
    recordId
  );

  await runTransaction(db, async (transaction) => {

    const snapshot = await transaction.get(recordRef);

    if (!snapshot.exists()) {
      throw new Error("This record no longer exists.");
    }

    if (snapshot.data().userId !== uid) {
      throw new Error(
        "You do not have permission to delete this record."
      );
    }

    transaction.delete(recordRef);

  });
}
