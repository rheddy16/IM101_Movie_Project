// Talks to the Express REST API (IM_SIA) for ALL data:
// movies, genres, directors, actors, reviews and movieActors (cast).
//
// The exported functions have the SAME names and parameters as the old
// firestoreService.js, so the components only had to change their import line.
// Login still uses Firebase Authentication (configuration/config.jsx).

import { Timestamp } from "firebase/firestore";
import { auth } from "../configuration/config";

// Empty during development: Vite forwards "/api" to http://localhost:3000.
// In production, set VITE_API_URL in .env.production to your deployed backend URL.
const API_BASE_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

// Collections the backend knows about.
const API_COLLECTIONS = [
  "movies",
  "genres",
  "directors",
  "actors",
  "reviews",
  "movieActors"
];

// Date fields that the website expects as Firestore Timestamps (it calls .toDate()).
const DATE_FIELDS = ["reviewDate"];

const SERVER_UNAVAILABLE =
  "Cannot reach the server. Make sure the backend is running, then refresh the page.";

function collectionUrl(collectionName) {
  if (!API_COLLECTIONS.includes(collectionName)) {
    throw new Error(`The "${collectionName}" collection is not available in the API.`);
  }
  return `${API_BASE_URL}/api/${collectionName}`;
}

// Timestamps cannot be sent as JSON, so they are sent as ISO date strings.
function prepareForSending(data) {
  const result = {};

  for (const [key, value] of Object.entries(data || {})) {
    if (value && typeof value.toDate === "function") {
      result[key] = value.toDate().toISOString();
    } else if (value instanceof Date) {
      result[key] = value.toISOString();
    } else {
      result[key] = value;
    }
  }

  return result;
}

// Turns ISO date strings from the API back into Firestore Timestamps,
// so existing code like review.reviewDate.toDate() keeps working.
function prepareReceived(record) {
  if (!record || typeof record !== "object") return record;

  const result = { ...record };

  for (const field of DATE_FIELDS) {
    if (typeof result[field] === "string") {
      const date = new Date(result[field]);
      if (!Number.isNaN(date.getTime())) {
        result[field] = Timestamp.fromDate(date);
      }
    }
  }

  return result;
}

// Adds the signed-in user's Firebase ID token to the request.
async function getAuthHeaders(requireAuth) {
  const user = auth.currentUser;

  if (!user) {
    if (requireAuth) {
      throw new Error("You must be signed in to do this.");
    }
    return {};
  }

  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

// One place that sends every request and turns problems into clear messages.
async function request(url, { method = "GET", body, requireAuth = false } = {}) {
  const headers = await getAuthHeaders(requireAuth);

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let response;

  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(prepareForSending(body)) : undefined
    });
  } catch {
    // Network error: server is off, wrong URL, or blocked by CORS.
    throw new Error(SERVER_UNAVAILABLE);
  }

  const text = await response.text();
  let data = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (!data && response.status >= 500) {
      // e.g. the Vite proxy could not connect to the backend
      throw new Error(SERVER_UNAVAILABLE);
    }

    const error = new Error(
      data?.message || `Request failed with status ${response.status}.`
    );
    error.status = response.status;
    throw error;
  }

  if (data === null) {
    // Usually means VITE_API_URL is wrong and we received a web page instead of JSON.
    throw new Error(
      "The server sent an unexpected response. Check the VITE_API_URL setting."
    );
  }

  return data;
}

/**
 * All records of a collection (public).
 * filters example: getAllRecords("reviews", { movieId: "movie3" })
 */
export async function getAllRecords(collectionName, filters = {}) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, value);
    }
  }

  const query = params.toString() ? `?${params}` : "";
  const records = await request(`${collectionUrl(collectionName)}${query}`);
  return records.map(prepareReceived);
}

/** Only the signed-in user's records. (uid is kept so old calls still work.) */
export async function getOwnedRecords(collectionName, uid) {
  if (!uid) {
    throw new Error("You must be signed in to load these records.");
  }

  const records = await request(`${collectionUrl(collectionName)}?owner=me`, {
    requireAuth: true
  });
  return records.map(prepareReceived);
}

/** One record by its ID, e.g. getRecordById("movies", "movie3"). */
export async function getRecordById(collectionName, recordId) {
  const record = await request(
    `${collectionUrl(collectionName)}/${encodeURIComponent(recordId)}`
  );
  return prepareReceived(record);
}

/**
 * Creates a record. The backend generates the next ID (movie1, review2, ...).
 * Returns { id, record } just like the old firestoreService.js.
 */
export async function createRecordWithSequentialId(collectionName, idField, data, uid) {
  if (!uid) {
    throw new Error("You must be signed in to create a record.");
  }

  const result = await request(collectionUrl(collectionName), {
    method: "POST",
    body: data,
    requireAuth: true
  });

  const record = prepareReceived(result.record);
  return { id: record.id, record };
}

/** Creates a new record or updates an existing one. Returns { id, record }. */
export async function saveRecord(collectionName, idField, data, uid, editingId = null) {
  if (!editingId) {
    return createRecordWithSequentialId(collectionName, idField, data, uid);
  }

  if (!uid) {
    throw new Error("You must be signed in to update a record.");
  }

  const result = await request(
    `${collectionUrl(collectionName)}/${encodeURIComponent(editingId)}`,
    { method: "PUT", body: data, requireAuth: true }
  );

  const record = prepareReceived(result.record);
  return { id: record.id, record };
}

/** Deletes a record you own. */
export async function deleteRecord(collectionName, recordId, uid) {
  if (!uid) {
    throw new Error("You must be signed in to delete a record.");
  }

  await request(
    `${collectionUrl(collectionName)}/${encodeURIComponent(recordId)}`,
    { method: "DELETE", requireAuth: true }
  );
}
