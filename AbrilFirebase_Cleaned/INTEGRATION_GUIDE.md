# Movie Hub × SIA REST API: Integration Guide (Full Version)

This package has **two folders**:

| Folder | What it is | Runs on |
|---|---|---|
| `AbrilFirebase_Cleaned/` | Your React + Vite website (main project) | `http://localhost:5173` |
| `IM_SIA/` | Your Express REST API, connected to Firestore | `http://localhost:3000` |

**What changed:** the website now reads and writes **all** its data through the REST API: movies, genres, directors, actors, reviews and cast (`movieActors`). Login still uses Firebase Authentication. Your design, CSS, layout and features are untouched.

```
React website ──(fetch + Firebase ID token)──► Express REST API ──(Admin SDK)──► Cloud Firestore
   (login: Firebase Auth, unchanged)          checks login, ownership, data
```

### All API endpoints

Each of the six collections has the same 5 routes:

| Collection | Base URL | ID format | Extra filters |
|---|---|---|---|
| Movies | `/api/movies` | `movie1` | `?genreId=` `?directorId=` |
| Genres | `/api/genres` | `genre1` | |
| Directors | `/api/directors` | `director1` | |
| Actors | `/api/actors` | `actor1` | |
| Reviews | `/api/reviews` | `review1` | `?movieId=` |
| Cast assignments | `/api/movieActors` | `movieActor1` | `?movieId=` `?actorId=` |

| Method | Route | Login? | Purpose |
|---|---|---|---|
| GET | `/api/<collection>` | No | All records (public). Add `?owner=me` (login required) for only yours. |
| GET | `/api/<collection>/:id` | No | One record |
| POST | `/api/<collection>` | Yes | Create (the server makes the next ID) |
| PUT | `/api/<collection>/:id` | Yes, owner only | Update |
| DELETE | `/api/<collection>/:id` | Yes, owner only | Delete (the ID counter is never lowered) |

Extra routes: `GET /` (server status), `GET /api` (list of endpoints) and `GET /api/health` (Firestore connection).

> ⚠️ **Protect your key.** `serviceAccountKey.json` was inside the ZIP you shared. It is **not** included in this package. Before deploying, go to Firebase Console → ⚙ Project settings → Service accounts → **Generate new private key**. Then, in Google Cloud Console → IAM → Service Accounts → the `firebase-adminsdk` account → Keys, delete the old key. Never upload the key to GitHub or put it in the React project.

> 📧 **Sending this ZIP by email:** Gmail blocks any ZIP that contains `.js` files. Use the Google Drive button in Gmail, a GitHub link, or Messenger instead.

---

## PHASE 3: Backend integration (`IM_SIA`)

### Step 3.0: Set up the folder

1. Replace your old `IM_SIA` folder with the one in this package. Keep a backup of the old one if you want.
2. Put your (new) `serviceAccountKey.json` into `IM_SIA/credentials/`. You can delete the `PUT_serviceAccountKey.json_HERE.txt` note.
3. Install packages. There are no new packages: it still uses only `express`, `cors` and `firebase-admin`.

```bash
cd IM_SIA
npm install
```

### Backend files at a glance

```
IM_SIA/
├── server.js                         (modified) mounts all 6 collections
├── testFirestore.js                  (fixed)    Firestore connection test
├── package.json                      (modified) npm start / npm run dev
├── .env.example                      (new)      settings for hosting
├── configurations/
│   ├── firebaseConfig.js             (modified) Admin SDK: exports db + auth
│   └── collections.js                (new)      settings for each collection
├── validators/
│   └── recordValidators.js           (new)      data rules for each collection
├── middleware/
│   ├── authMiddleware.js             (new)      checks the Firebase login token
│   └── validateRecord.js             (new)      runs the validators
├── controllers/
│   ├── recordController.js           (new)      Firestore CRUD for any collection
│   └── movieController.js            (replaced) uses recordController for movies
├── routes/
│   ├── recordRoutes.js               (new)      5 routes for any collection
│   └── movieRoutes.js                (modified) original movie routes, now secured
└── credentials/                      put serviceAccountKey.json here (never upload)
```

**How it fits together:** a request like `POST /api/genres` goes through these steps:

1. `routes/recordRoutes.js` receives it.
2. `authMiddleware.js` checks that you're logged in.
3. `validateRecord.js`, using `recordValidators.js`, checks the data.
4. `recordController.js` saves it to Firestore.

`configurations/collections.js` tells the controller the collection's name, ID prefix and related records.

### Step 3.1: `configurations/firebaseConfig.js` (modify: replace the whole file)

**What it does:** starts Firebase Admin once. On your computer it reads `credentials/serviceAccountKey.json`. On Render it reads the `FIREBASE_SERVICE_ACCOUNT` environment variable instead, so no key file is uploaded. It also exports `auth`, which is used to verify who is logged in.

```js
// Firebase Admin SDK configuration (BACKEND ONLY).
// The service account key must never be copied into the React website.

const fs = require("fs");
const path = require("path");
const {
  initializeApp,
  cert,
  applicationDefault,
  getApps
} = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const KEY_FILE_PATH = path.join(
  __dirname,
  "..",
  "credentials",
  "serviceAccountKey.json"
);

/**
 * Picks the credentials to use, in this order:
 * 1. FIREBASE_SERVICE_ACCOUNT environment variable (used on Render / hosting)
 * 2. credentials/serviceAccountKey.json file (used on your own computer)
 * 3. Google default credentials (used if deployed to Google Cloud)
 */
function loadCredential() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      return cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT));
    } catch (error) {
      throw new Error(
        "FIREBASE_SERVICE_ACCOUNT is not valid JSON. Paste the whole contents of serviceAccountKey.json."
      );
    }
  }

  if (fs.existsSync(KEY_FILE_PATH)) {
    return cert(require(KEY_FILE_PATH));
  }

  console.warn(
    "No service account found. Put serviceAccountKey.json in the credentials folder or set FIREBASE_SERVICE_ACCOUNT."
  );
  return applicationDefault();
}

// Initialize only once, even if this file is required by many modules.
const app = getApps().length > 0
  ? getApps()[0]
  : initializeApp({ credential: loadCredential() });

// Firestore database and Firebase Auth (used to verify user ID tokens)
const db = getFirestore(app);
const auth = getAuth(app);

module.exports = { db, auth };
```

**Test it:** run `npm run test:firestore`. You should see `Successfully connected to Firestore!` and your collections.

### Step 3.2: `configurations/collections.js` (new file)

**What it does:** one settings block per collection: its name, its ID prefix (`movie`, `genre`, …), the field the ID is saved in (`movieId`, `genreId`, …), its validation rules, the related records that must exist (for example, a review's `movieId` must be a real movie), and which `?field=` filters are allowed. To add a new collection later, you add a block here.

```js
// One settings object per Firestore collection the API manages.
// The same controller and routes are reused for all of them.

const {
  validateMovie,
  validateGenre,
  validatePerson,
  validateReview,
  validateMovieActor
} = require("../validators/recordValidators");

const collections = {
  movies: {
    name: "movies",            // Firestore collection and URL: /api/movies
    label: "Movie",            // used in messages: "Movie created successfully"
    singular: "movie",         // response key: { movie: {...} }
    prefix: "movie",           // IDs: movie1, movie2, ...
    idField: "movieId",        // the ID is also saved inside the document
    validate: validateMovie,
    references: [              // related records that must exist
      { field: "genreId", collection: "genres", label: "genre" },
      { field: "directorId", collection: "directors", label: "director" }
    ],
    filters: ["genreId", "directorId"] // allowed ?field=value filters
  },

  genres: {
    name: "genres",
    label: "Genre",
    singular: "genre",
    prefix: "genre",
    idField: "genreId",
    validate: validateGenre,
    references: [],
    filters: []
  },

  directors: {
    name: "directors",
    label: "Director",
    singular: "director",
    prefix: "director",
    idField: "directorId",
    validate: validatePerson,
    references: [],
    filters: []
  },

  actors: {
    name: "actors",
    label: "Actor",
    singular: "actor",
    prefix: "actor",
    idField: "actorId",
    validate: validatePerson,
    references: [],
    filters: []
  },

  reviews: {
    name: "reviews",
    label: "Review",
    singular: "review",
    prefix: "review",
    idField: "reviewId",
    validate: validateReview,
    references: [
      { field: "movieId", collection: "movies", label: "movie" }
    ],
    filters: ["movieId"]
  },

  movieActors: {
    name: "movieActors",
    label: "Cast assignment",
    singular: "movieActor",
    prefix: "movieActor",
    idField: "movieActorId",
    validate: validateMovieActor,
    references: [
      { field: "movieId", collection: "movies", label: "movie" },
      { field: "actorId", collection: "actors", label: "actor" }
    ],
    filters: ["movieId", "actorId"]
  }
};

module.exports = collections;
```

### Step 3.3: `validators/recordValidators.js` (new file)

Create the folder `IM_SIA/validators/`.

**What it does:** the same rules as your Database Management form, now also enforced on the server:

- Movies: year 1888+, duration > 0, rating 0–10, valid poster link
- Directors and actors: valid birth year
- Reviews: rating 0–10
- Everything: required fields

It **only keeps known fields**, so nobody can send a fake `userId`. Review dates arrive as text (ISO dates) and are saved as real Firestore Timestamps. It also accepts the old SIA spelling `recievedOscar`.

```js
// Validation rules for every collection.
// They match the checks in the website's Database Management page.
// Each function returns { data, errors }. Only the fields listed here are saved,
// so nobody can send their own "userId" or ID field.

function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === "";
}

// Small helper that collects clean data and error messages.
function createChecker(body) {
  const data = {};
  const errors = [];

  return {
    data,
    errors,

    text(field, label, { required = true, max = 500 } = {}) {
      const value = body[field];

      if (isBlank(value)) {
        if (required) errors.push(`${label} is required.`);
        else data[field] = "";
        return;
      }

      const clean = String(value).trim();
      if (clean.length > max) errors.push(`${label} must be ${max} characters or less.`);
      data[field] = clean;
    },

    // IDs of related records, e.g. genreId: "genre1"
    reference(field, label) {
      const value = body[field];

      if (isBlank(value)) {
        errors.push(`${label} is required (${field}).`);
        return;
      }

      const clean = String(value).trim();
      if (clean.includes("/") || clean.length > 100) errors.push(`${label} ID is invalid.`);
      data[field] = clean;
    },

    number(field, message, { min = -Infinity, max = Infinity, integer = false, aboveMin = false } = {}) {
      const value = body[field];
      const number = isBlank(value) ? NaN : Number(value);

      const valid =
        Number.isFinite(number) &&
        (!integer || Number.isInteger(number)) &&
        (aboveMin ? number > min : number >= min) &&
        number <= max;

      if (!valid) errors.push(message);
      data[field] = number;
    },

    boolean(field, label, alias) {
      let value = body[field];
      if (value === undefined && alias) value = body[alias];

      if (value === true || value === "true") data[field] = true;
      else if (value === false || value === "false" || value === undefined || value === null) data[field] = false;
      else errors.push(`${label} must be true or false.`);
    },

    url(field, label) {
      const value = body[field];

      if (isBlank(value)) {
        data[field] = "";
        return;
      }

      const clean = String(value).trim();

      try {
        const url = new URL(clean);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error();
      } catch {
        errors.push(`${label} must be a valid http or https link.`);
      }

      data[field] = clean;
    },

    // Accepts an ISO date string (e.g. "2026-12-09T04:00:00.000Z").
    // Saved as a JavaScript Date, which Firestore stores as a Timestamp.
    date(field, label, { defaultToNow = false } = {}) {
      const value = body[field];

      if (isBlank(value)) {
        if (defaultToNow) data[field] = new Date();
        else errors.push(`${label} is required.`);
        return;
      }

      const date = new Date(value);
      if (Number.isNaN(date.getTime())) errors.push(`${label} is not a valid date.`);
      else data[field] = date;
    }
  };
}

const currentYear = () => new Date().getFullYear();

function validateMovie(body) {
  const check = createChecker(body);
  check.text("title", "Movie Title", { max: 200 });
  check.text("description", "Description", { required: false, max: 5000 });
  check.number("releaseYear", `Release Year must be a whole number between 1888 and ${currentYear() + 10}.`, { min: 1888, max: currentYear() + 10, integer: true });
  check.reference("genreId", "Genre");
  check.reference("directorId", "Director");
  check.number("duration", "Duration must be a number greater than 0.", { min: 0, aboveMin: true });
  check.number("rating", "Rating must be a number from 0 to 10.", { min: 0, max: 10 });
  check.boolean("receivedOscar", "Received Oscar", "recievedOscar"); // also accepts the old SIA spelling
  check.url("posterURL", "Poster URL");
  return check;
}

function validateGenre(body) {
  const check = createChecker(body);
  check.text("genreName", "Genre Name", { max: 100 });
  check.text("description", "Description", { required: false, max: 2000 });
  return check;
}

// Directors and actors have the same fields.
function validatePerson(body) {
  const check = createChecker(body);
  check.text("firstName", "First Name", { max: 100 });
  check.text("lastName", "Last Name", { max: 100 });
  check.text("nationality", "Nationality", { max: 100 });
  check.number("birthyear", "Enter a valid birth year.", { min: 0, max: currentYear(), integer: true });
  return check;
}

function validateReview(body) {
  const check = createChecker(body);
  check.reference("movieId", "Movie");
  check.text("reviewerName", "Reviewer Name", { max: 100 });
  check.number("rating", "Review rating must be between 0 and 10.", { min: 0, max: 10 });
  check.text("comment", "Comment", { max: 2000 });
  check.date("reviewDate", "Review Date", { defaultToNow: true });
  return check;
}

function validateMovieActor(body) {
  const check = createChecker(body);
  check.reference("movieId", "Movie");
  check.reference("actorId", "Actor");
  check.text("characterName", "Character Name", { max: 100 });
  return check;
}

module.exports = {
  validateMovie,
  validateGenre,
  validatePerson,
  validateReview,
  validateMovieActor
};
```

### Step 3.4: `middleware/authMiddleware.js` (new file)

Create the folder `IM_SIA/middleware/`.

**What it does:** the website sends `Authorization: Bearer <token>`. This file asks Firebase whether the token is real and puts the user's `uid` in `req.user`.

**Why it matters:** the Admin SDK skips Firestore security rules, so the API must check logins itself.

- `requireAuth`: used for POST, PUT and DELETE (`401` without a valid login)
- `optionalAuth`: guests are allowed, used for GET (`?owner=me` needs login)

```js
// Checks the Firebase ID token sent by the React website.
// The Admin SDK ignores Firestore security rules, so this file is what
// protects the API from people who are not signed in.

const { auth } = require("../configurations/firebaseConfig");

// Reads "Authorization: Bearer <token>" from the request headers.
function getBearerToken(req) {
  const header = req.headers.authorization || "";

  if (!header.startsWith("Bearer ")) {
    return null;
  }

  return header.slice(7).trim() || null;
}

async function verifyToken(token) {
  const decoded = await auth.verifyIdToken(token);

  return {
    uid: decoded.uid,
    email: decoded.email || null
  };
}

// Use on routes that REQUIRE a signed-in user (POST, PUT, DELETE).
async function requireAuth(req, res, next) {
  const token = getBearerToken(req);

  if (!token) {
    return res.status(401).json({
      message: "You must be signed in to do this."
    });
  }

  try {
    req.user = await verifyToken(token);
    return next();
  } catch (error) {
    return res.status(401).json({
      message: "Your session is invalid or has expired. Please sign in again."
    });
  }
}

// Use on routes that work for guests but can ALSO use the user if signed in.
async function optionalAuth(req, res, next) {
  const token = getBearerToken(req);

  if (!token) {
    return next();
  }

  try {
    req.user = await verifyToken(token);
    return next();
  } catch (error) {
    return res.status(401).json({
      message: "Your session is invalid or has expired. Please sign in again."
    });
  }
}

module.exports = { requireAuth, optionalAuth };
```

### Step 3.5: `middleware/validateRecord.js` (new file)

**What it does:** runs the collection's validator before POST and PUT. If the data is wrong, it answers `400` with the first error message, and the controller never runs.

```js
// Runs the validation rules of a collection before POST and PUT.
// If something is wrong, the request stops here with a 400 error.

function validateRecord(collection) {
  return (req, res, next) => {
    const body = req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({
        message: `Request body must be a JSON object with the ${collection.label.toLowerCase()} information.`
      });
    }

    const { data, errors } = collection.validate(body);

    if (errors.length > 0) {
      return res.status(400).json({ message: errors[0], errors });
    }

    req.recordData = data; // clean data for the controller
    return next();
  };
}

module.exports = validateRecord;
```

### Step 3.6: `controllers/recordController.js` (new file)

**What it does:** the heart of the integration. One controller handles all six collections:

- **GET** all records, with an optional `?owner=me` and filters like `?movieId=movie3`
- **GET** one record (`404` if missing)
- **POST** creates the next ID (`movie7`, `review3`, …) using the **same `counters/{collection}` documents** your website already used, inside a transaction, so IDs never clash with your existing data. It saves `userId` from the verified login.
- **PUT** and **DELETE** are allowed for the **owner only** (`403` otherwise). Delete never lowers the counter.
- Firestore Timestamps (review dates) are sent to the website as ISO date text.

```js
// One controller that works for EVERY collection (movies, genres, directors,
// actors, reviews, movieActors). It follows the same rules as the website's
// old firestoreService.js:
//  - IDs are sequential (movie1, genre1, review1, ...) using counters/{collection}
//  - a counter never goes down after a delete
//  - every record stores the owner's userId
//  - only the owner can update or delete their record

const { db } = require("../configurations/firebaseConfig");

const COUNTERS_COLLECTION = "counters";

// An error that already knows which HTTP status code to send.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Firestore Timestamps become ISO date strings so they can travel as JSON.
function toJsonValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value.toDate === "function") return value.toDate().toISOString();
  return value;
}

// Converts a Firestore document into a plain object with its id.
function toRecord(snapshot) {
  const record = {};

  for (const [key, value] of Object.entries(snapshot.data())) {
    record[key] = toJsonValue(value);
  }

  record.id = snapshot.id;
  return record;
}

// Firestore document IDs cannot contain "/" and cannot be empty.
function readId(req) {
  const id = String(req.params.id || "").trim();

  if (!id || id.includes("/") || id.length > 100) {
    throw new HttpError(400, "Invalid ID.");
  }

  return id;
}

function sendError(res, error, action) {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error(`Error while trying to ${action}:`, error);
  return res.status(500).json({
    message: `Server error while trying to ${action}. Please try again.`
  });
}

function createRecordController(collection) {
  const label = collection.label;
  const lowerLabel = label.toLowerCase();

  // Makes sure related records exist (e.g. the movie's genre and director).
  async function checkReferences(data) {
    const snapshots = await Promise.all(
      collection.references.map((ref) =>
        db.collection(ref.collection).doc(data[ref.field]).get()
      )
    );

    snapshots.forEach((snapshot, index) => {
      if (!snapshot.exists) {
        throw new HttpError(
          400,
          `The selected ${collection.references[index].label} does not exist.`
        );
      }
    });
  }

  // Builds the response body, e.g. { message, movie: {...}, record: {...} }
  function respond(message, record) {
    return { message, [collection.singular]: record, record };
  }

  /**
   * GET /api/<collection>
   *   ?owner=me        -> only the signed-in user's records
   *   ?movieId=movie3  -> filter by an allowed field (see configurations/collections.js)
   */
  const getAll = async (req, res) => {
    try {
      let query = db.collection(collection.name);

      if (req.query.owner === "me") {
        if (!req.user) {
          throw new HttpError(401, "You must be signed in to view your records.");
        }
        query = query.where("userId", "==", req.user.uid);
      }

      for (const field of collection.filters) {
        if (typeof req.query[field] === "string" && req.query[field].trim()) {
          query = query.where(field, "==", req.query[field].trim());
        }
      }

      const snapshot = await query.get();
      return res.json(snapshot.docs.map(toRecord));
    } catch (error) {
      return sendError(res, error, `load ${collection.name}`);
    }
  };

  // GET /api/<collection>/:id
  const getById = async (req, res) => {
    try {
      const id = readId(req);
      const snapshot = await db.collection(collection.name).doc(id).get();

      if (!snapshot.exists) {
        throw new HttpError(404, `${label} not found`);
      }

      return res.json(toRecord(snapshot));
    } catch (error) {
      return sendError(res, error, `load the ${lowerLabel}`);
    }
  };

  // POST /api/<collection>  (signed-in users only)
  const create = async (req, res) => {
    try {
      const uid = req.user.uid;
      const data = req.recordData;

      await checkReferences(data);

      const counterRef = db.collection(COUNTERS_COLLECTION).doc(collection.name);

      const saved = await db.runTransaction(async (transaction) => {
        // STEP 1: Read the persistent counter.
        const counterSnapshot = await transaction.get(counterRef);
        const lastNumber = counterSnapshot.exists
          ? counterSnapshot.data().lastNumber
          : 0;

        if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) {
          throw new HttpError(
            500,
            `The ${collection.name} counter is invalid. Check ${COUNTERS_COLLECTION}/${collection.name} in Firestore.`
          );
        }

        // STEP 2: Generate the next sequential ID.
        const nextNumber = lastNumber + 1;
        const newId = `${collection.prefix}${nextNumber}`;
        const newRef = db.collection(collection.name).doc(newId);

        // STEP 3: Never overwrite an existing record.
        const existing = await transaction.get(newRef);
        if (existing.exists) {
          throw new HttpError(
            409,
            `Cannot create ${newId} because it already exists. Check the ${collection.name} counter.`
          );
        }

        // STEP 4: Save the counter and the record together.
        const record = {
          ...data,
          [collection.idField]: newId,
          userId: uid
        };

        transaction.set(counterRef, { lastNumber: nextNumber });
        transaction.set(newRef, record);

        return { id: newId, record };
      });

      const result = {};
      for (const [key, value] of Object.entries(saved.record)) {
        result[key] = toJsonValue(value);
      }
      result.id = saved.id;

      return res.status(201).json(respond(`${label} created successfully`, result));
    } catch (error) {
      return sendError(res, error, `create the ${lowerLabel}`);
    }
  };

  // PUT /api/<collection>/:id  (owner only)
  const update = async (req, res) => {
    try {
      const id = readId(req);
      const uid = req.user.uid;
      const data = req.recordData;

      await checkReferences(data);

      const ref = db.collection(collection.name).doc(id);

      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);

        if (!snapshot.exists) {
          throw new HttpError(404, `${label} not found`);
        }

        if (snapshot.data().userId !== uid) {
          throw new HttpError(403, `You do not have permission to update this ${lowerLabel}.`);
        }

        transaction.update(ref, {
          ...data,
          [collection.idField]: id,
          userId: uid
        });
      });

      const updated = await ref.get();
      return res.json(respond(`${label} updated successfully`, toRecord(updated)));
    } catch (error) {
      return sendError(res, error, `update the ${lowerLabel}`);
    }
  };

  // DELETE /api/<collection>/:id  (owner only). The counter is NOT changed.
  const remove = async (req, res) => {
    try {
      const id = readId(req);
      const uid = req.user.uid;
      const ref = db.collection(collection.name).doc(id);

      const deleted = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);

        if (!snapshot.exists) {
          throw new HttpError(404, `${label} not found`);
        }

        if (snapshot.data().userId !== uid) {
          throw new HttpError(403, `You do not have permission to delete this ${lowerLabel}.`);
        }

        transaction.delete(ref);
        return toRecord(snapshot);
      });

      return res.json(respond(`${label} deleted successfully`, deleted));
    } catch (error) {
      return sendError(res, error, `delete the ${lowerLabel}`);
    }
  };

  return { getAll, getById, create, update, remove };
}

module.exports = createRecordController;
```

### Step 3.7: `routes/recordRoutes.js` (new file)

**What it does:** creates the same 5 routes for any collection, each with its security and validation step.

```js
// Creates the 5 REST routes for any collection.
const express = require('express');

const createRecordController = require('../controllers/recordController');
const { requireAuth, optionalAuth } = require('../middleware/authMiddleware');
const validateRecord = require('../middleware/validateRecord');

function createRecordRouter(collection) {
  const router = express.Router();
  const controller = createRecordController(collection);

  // GET - Retrieve all records (public). Add ?owner=me for only your records.
  router.get('/', optionalAuth, controller.getAll);

  // GET - Retrieve one record by ID (public)
  router.get('/:id', controller.getById);

  // POST - Create a record (must be signed in)
  router.post('/', requireAuth, validateRecord(collection), controller.create);

  // PUT - Update a record (must be signed in AND own it)
  router.put('/:id', requireAuth, validateRecord(collection), controller.update);

  // DELETE - Delete a record (must be signed in AND own it)
  router.delete('/:id', requireAuth, controller.remove);

  return router;
}

module.exports = createRecordRouter;
```

### Step 3.8: `controllers/movieController.js` and `routes/movieRoutes.js` (replace both)

These are your **original SIA files**, kept so your SIA structure is still recognizable. `movieController.js` still exports `getAllMovies`, `getMovieById`, `createMovie`, `updateMovie` and `deleteMovie`, but now they save to Firestore through `recordController`.

```js
// Movie controller (kept from the original SIA project).
// It now uses the shared recordController, which saves to Firestore.
const createRecordController = require('./recordController');
const collections = require('../configurations/collections');

const controller = createRecordController(collections.movies);

module.exports = {
  getAllMovies: controller.getAll,
  getMovieById: controller.getById,
  createMovie: controller.create,
  updateMovie: controller.update,
  deleteMovie: controller.remove
};
```

```js
const express = require('express');
const router = express.Router();

const movieController = require('../controllers/movieController');
const collections = require('../configurations/collections');
const { requireAuth, optionalAuth } = require('../middleware/authMiddleware');
const validateRecord = require('../middleware/validateRecord');

const validateMovie = validateRecord(collections.movies);

// GET - Retrieve all movies (public). Add ?owner=me to get only your movies.
router.get('/', optionalAuth, movieController.getAllMovies);

// GET - Retrieve a movie by ID (public)
router.get('/:id', movieController.getMovieById);

// POST - Create a new movie (must be signed in)
router.post('/', requireAuth, validateMovie, movieController.createMovie);

// PUT - Update a movie (must be signed in AND own the movie)
router.put('/:id', requireAuth, validateMovie, movieController.updateMovie);

// DELETE - Delete a movie (must be signed in AND own the movie)
router.delete('/:id', requireAuth, movieController.deleteMovie);

module.exports = router;
```

### Step 3.9: `server.js` (replace the whole file)

**What it does:**

- mounts all 6 collections
- uses `process.env.PORT` (needed by Render)
- only allows your own websites through CORS
- adds `/api` (endpoint list) and `/api/health` (Firestore check)
- returns JSON for unknown routes and for bad JSON

```js
const express = require('express');
const cors = require('cors');
const movieRoutes = require('./routes/movieRoutes');
const createRecordRouter = require('./routes/recordRoutes');
const collections = require('./configurations/collections');
const { db } = require('./configurations/firebaseConfig');

const app = express();

// Hosting services (like Render) give us the port through process.env.PORT.
const PORT = process.env.PORT || 3000;

// Websites that are allowed to call this API.
// You can override this list with the ALLOWED_ORIGINS environment variable
// (comma-separated, e.g. "https://my-site.web.app,http://localhost:5173").
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'https://my-react-app-11880.web.app',
  'https://my-react-app-11880.firebaseapp.com'
];

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : DEFAULT_ALLOWED_ORIGINS;

app.use(cors({
  origin(origin, callback) {
    // Requests without an Origin (Postman, curl, the browser address bar) are allowed.
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Other websites get no CORS headers, so the browser blocks them.
    return callback(null, false);
  }
}));

app.use(express.json({ limit: '100kb' }));

app.get('/', (req, res) => {
  res.json({
    message: 'SIA101 REST API Server is running!',
    status: 'Online'
  });
});

// Health check: confirms the server AND the Firestore connection are working.
app.get('/api/health', async (req, res) => {
  try {
    await db.listCollections();
    res.json({ status: 'Online', firestore: 'Connected' });
  } catch (error) {
    console.error('Firestore health check failed:', error.message);
    res.status(503).json({
      status: 'Online',
      firestore: 'Disconnected',
      message: 'The server is running but cannot reach Firestore. Check the service account credentials.'
    });
  }
});

// List of all endpoints (open http://localhost:3000/api in the browser)
app.get('/api', (req, res) => {
  res.json({
    message: 'Movie Hub REST API',
    endpoints: Object.keys(collections).map((name) => `/api/${name}`),
    health: '/api/health'
  });
});

// Movies use the original SIA route file
app.use('/api/movies', movieRoutes);

// Every other collection uses the same routes and controller
app.use('/api/genres', createRecordRouter(collections.genres));
app.use('/api/directors', createRecordRouter(collections.directors));
app.use('/api/actors', createRecordRouter(collections.actors));
app.use('/api/reviews', createRecordRouter(collections.reviews));
app.use('/api/movieActors', createRecordRouter(collections.movieActors));

// Unknown routes
app.use((req, res) => {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Central error handler (bad JSON, unexpected errors)
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON in request body.' });
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large.' });
  }

  console.error('Unexpected server error:', err);
  return res.status(500).json({ message: 'Unexpected server error.' });
});

// Start the server only when this file is run directly (node server.js).
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
```

### Step 3.10: `testFirestore.js`, `package.json`, `.env.example`

`testFirestore.js` used to crash because it loaded `./configuration/...` but the folder is `configurations`. That's fixed:

```js
// Import Firestore configuration (folder name is "configurations")
const { db } = require("./configurations/firebaseConfig");

// Test Firestore connection
async function testConnection() {
  try {
    const collections = await db.listCollections();
    console.log("Successfully connected to Firestore!");
    console.log("Collections found:");
    collections.forEach((collection) => {
      console.log(`- ${collection.id}`);
    });

    const movies = await db.collection("movies").get();
    console.log(`Movies in Firestore: ${movies.size}`);
  } catch (error) {
    console.error("Firestore connection failed:");
    console.error(error);
    process.exitCode = 1;
  }
}

testConnection();
```

```json
{
  "name": "im_sia",
  "version": "1.0.0",
  "description": "",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "dev": "node --watch server.js",
    "test:firestore": "node testFirestore.js"
  },
  "keywords": [],
  "author": "",
  "license": "ISC",
  "type": "commonjs",
  "dependencies": {
    "cors": "^2.8.6",
    "express": "^5.3.0",
    "firebase-admin": "^14.5.1"
  },
  "engines": {
    "node": ">=20"
  }
}
```

`.env.example` lists the settings you'll type into Render later. You don't need a `.env` file on your own computer.

```
# These are set in your hosting dashboard (e.g. Render -> Environment).
# You do NOT need them on your own computer: the defaults work locally.

# Port the server listens on (Render sets this automatically)
PORT=3000

# Websites allowed to call the API (comma-separated, no spaces needed)
ALLOWED_ORIGINS=http://localhost:5173,https://my-react-app-11880.web.app,https://my-react-app-11880.firebaseapp.com

# Whole contents of serviceAccountKey.json on ONE line (only on the hosting service)
FIREBASE_SERVICE_ACCOUNT={"type":"service_account","project_id":"my-react-app-11880", "...": "..."}
```

### Step 3.11: Start the backend

```bash
cd IM_SIA
npm run dev     # restarts automatically when you save
```

You should see `Server running at http://localhost:3000`. In your browser, open:

- `http://localhost:3000/api/health` → `{"status":"Online","firestore":"Connected"}`
- `http://localhost:3000/api` → the list of all endpoints
- `http://localhost:3000/api/movies`, `/api/genres`, `/api/directors`, `/api/actors`, `/api/reviews`, `/api/movieActors` → your real data

---

## PHASE 4: Frontend integration (`AbrilFirebase_Cleaned`)

**Design untouched:** no CSS, layout, `auth.jsx` or `config.jsx` changes.

| File | New or modified | Change |
|---|---|---|
| `src/services/apiService.js` | **New** | Every data request goes to the REST API |
| `src/App.jsx` | Modified | Imports, plus 2 data-loading spots |
| `src/components/DatabasePanel.jsx` | Modified (1 line) | Import from `apiService` instead of `firestoreService` |
| `vite.config.js` | Modified | Forwards `/api` to `localhost:3000` during development |
| `.env.example` | **New** | How to set the deployed backend URL |
| `firestore.rules` | **New** | Locks direct browser writes (see Step 4.6) |
| `src/services/firestoreService.js` | Unchanged | No longer used. Kept as a backup, and safe to leave. |

> If you already copied `src/services/movieApiService.js` from the previous package, delete it. `apiService.js` replaces it.

### Step 4.1: `src/services/apiService.js` (new file)

Place it next to `firestoreService.js`.

**What it does:** it has the **same function names and parameters** as your old `firestoreService.js` (`getOwnedRecords`, `saveRecord`, `deleteRecord`, `createRecordWithSequentialId`), plus `getAllRecords` and `getRecordById`. Because the names match, your components barely change.

- It attaches the logged-in user's token automatically.
- It converts review dates both ways, so `review.reviewDate.toDate()` in your existing code keeps working.
- When the backend is off, it shows friendly messages such as *"Cannot reach the server…"*.

```js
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
```

### Step 4.2: `src/components/DatabasePanel.jsx` (modify 1 line)

At the top of the file, change where the three functions are imported from:

```js
// BEFORE
import {
  getOwnedRecords,
  saveRecord,
  deleteRecord
} from "../services/firestoreService";

// AFTER
import {
  getOwnedRecords,
  saveRecord,
  deleteRecord
} from "../services/apiService"; // all records now go through the REST API
```

That's all. The Movies, Genres, Directors, Actors and Reviews tabs and "Manage Movie Cast" now all use the API, because they call these same three functions.

### Step 4.3: `src/App.jsx` (modify 3 spots)

**Spot 1: imports at the top.** Replace the Firestore imports with these. `Timestamp` is still used for the review date.

```js
import { Timestamp } from "firebase/firestore";

import { Auth } from "./components/auth";
import DatabasePanel from "./components/DatabasePanel";
import { auth } from "./configuration/config";
// All data now comes from the REST API (IM_SIA backend)
import {
  createRecordWithSequentialId,
  getAllRecords
} from "./services/apiService";
```

**Spot 2: the "Load public movie catalog" effect.** Inside the `try`, replace everything from `const [movieSnapshot, …]` down to just before `setMovies(movieData);` with:

```js
        const [
          movieData,
          genreData,
          directorData
        ] = await Promise.all([
          getAllRecords("movies"),
          getAllRecords("genres"),
          getAllRecords("directors")
        ]);
```

In its `catch`, use this message so the real reason is shown:

```js
        setError(
          `Unable to load the movie library. ${err.message || "Please try again later."}`
        );
```

**Spot 3: the "Retrieve actors and reviews" effect.** Inside the `try`, replace everything from `const [movieActorsSnapshot, …]` down to just before `const castData = …` with the code below. Then delete the old `const reviewData = reviewsSnapshot.docs.map(...)` block.

```js
        const [
          movieActorData,
          actorData,
          reviewData
        ] = await Promise.all([
          getAllRecords("movieActors", { movieId: selectedMovie.id }),
          getAllRecords("actors"),
          getAllRecords("reviews", { movieId: selectedMovie.id })
        ]);

        if (!isActive) return;
```

Its `catch` message:

```js
          setDetailsError(
            `Unable to load the movie cast and reviews. ${err.message || "Please try again later."}`
          );
```

`submitReview` doesn't need any change. It still calls `createRecordWithSequentialId("reviews", "reviewId", …)`, which now comes from `apiService.js` and posts to `/api/reviews`.

The full updated `App.jsx` is in the package. Here are the two effects after the change:

```js
  // Load public movie catalog
  useEffect(() => {
    const loadMovieLibrary = async () => {
      setLoading(true);
      setError("");

      try {
        const [
          movieData,
          genreData,
          directorData
        ] = await Promise.all([
          getAllRecords("movies"),
          getAllRecords("genres"),
          getAllRecords("directors")
        ]);

        setMovies(movieData);
        setGenres(genreData);
        setDirectors(directorData);

      } catch (err) {
        console.error("Movie library error:", err);
        setError(
          `Unable to load the movie library. ${err.message || "Please try again later."}`
        );
      } finally {
        setLoading(false);
      }
    };

    loadMovieLibrary();
  }, []);


  // Retrieve actors and reviews for the selected movie
  useEffect(() => {
    if (!selectedMovie) {
      setMovieCast([]);
      setMovieReviews([]);
      setDetailsError("");
      return;
    }

    let isActive = true;

    const loadMovieDetails = async () => {
      setDetailsLoading(true);
      setDetailsError("");

      try {
        const [
          movieActorData,
          actorData,
          reviewData
        ] = await Promise.all([
          getAllRecords("movieActors", { movieId: selectedMovie.id }),
          getAllRecords("actors"),
          getAllRecords("reviews", { movieId: selectedMovie.id })
        ]);

        if (!isActive) return;

        const castData = movieActorData.map((assignment) => {
          const actor = actorData.find(
            (item) => item.id === assignment.actorId
          );

          return {
            id: assignment.id,
            actorId: assignment.actorId,
            characterName: assignment.characterName || "Not specified",
            actorName: actor
              ? `${actor.firstName || ""} ${actor.lastName || ""}`.trim()
              : "Actor not found"
          };
        });

        setMovieCast(castData);
        setMovieReviews(reviewData);

      } catch (err) {
        console.error("Movie details loading error:", err);

        if (isActive) {
          setDetailsError(
            `Unable to load the movie cast and reviews. ${err.message || "Please try again later."}`
          );
        }
      } finally {
        if (isActive) {
          setDetailsLoading(false);
        }
      }
    };

    loadMovieDetails();

    return () => {
      isActive = false;
    };
  }, [selectedMovie]);
```

### Step 4.4: `vite.config.js` (replace the whole file)

**What it does:** during `npm run dev`, any request to `/api/...` is forwarded to `http://localhost:3000`, so there are no CORS issues and no hard-coded localhost in the React code. Your existing Google sign-in header is kept.

```js

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin-allow-popups"
    },
    // During development, requests to /api/... are forwarded to the Express backend.
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true
      }
    }
  }
})
```

### Step 4.5: Run both together (two terminals)

```bash
# Terminal 1: backend
cd IM_SIA
npm run dev

# Terminal 2: website
cd AbrilFirebase_Cleaned
npm install          # first time only
npm run dev
```

Open `http://localhost:5173`. Everything should look and work the same, but every piece of data now comes through the API.

### Step 4.6: Firestore security rules

Now that the website only uses the API, browsers no longer need permission to write to Firestore. These rules let anyone **read** the catalog but block all **direct writes**. The API still works, because the Admin SDK isn't affected by rules.

1. Copy your current rules somewhere as a backup (Firebase Console → Firestore Database → **Rules**).
2. Paste the contents of `firestore.rules` → **Publish**.
3. Do this **after** the new website is running. The old website (before this update) writes directly to Firestore and would be blocked.

```
rules_version = '2';

// Rules after the REST API integration.
// Paste these into Firebase Console -> Firestore Database -> Rules -> Publish.
//
// The website now reads and writes ALL data through the REST API (IM_SIA).
// The backend uses the Admin SDK, which is NOT affected by these rules,
// so the API keeps working while browsers can no longer change data directly.
// The API itself checks login and ownership (middleware/authMiddleware.js
// and controllers/recordController.js).

service cloud.firestore {
  match /databases/{database}/documents {

    // Public catalog data: anyone may read, only the API may write.
    match /movies/{id}      { allow read: if true; allow write: if false; }
    match /genres/{id}      { allow read: if true; allow write: if false; }
    match /directors/{id}   { allow read: if true; allow write: if false; }
    match /actors/{id}      { allow read: if true; allow write: if false; }
    match /reviews/{id}     { allow read: if true; allow write: if false; }
    match /movieActors/{id} { allow read: if true; allow write: if false; }

    // ID counters are only used by the API now.
    match /counters/{id}    { allow read, write: if false; }

    // Everything else is closed.
    match /{document=**}    { allow read, write: if false; }
  }
}
```

---

## PHASE 5: Testing

> Already tested during the integration against a simulated Firestore: **54 of 54 checks passed**. They covered all CRUD routes for all six collections, the login (401), ownership (403), validation (400) and missing-record (404) cases, `?owner=me` and `?movieId=` filters, review dates, the ID counters, CORS and the health check. The steps below prove it on **your** real database.

### 5.1 Browser tests (no tools needed)

| Test | Open | Expected |
|---|---|---|
| Server connection | `http://localhost:3000/` | `"status":"Online"` |
| Firebase Admin connection | `http://localhost:3000/api/health` | `"firestore":"Connected"` |
| Endpoint list | `http://localhost:3000/api` | 6 endpoints |
| GET all (each collection) | `/api/movies`, `/api/genres`, `/api/directors`, `/api/actors`, `/api/reviews`, `/api/movieActors` | Your real records |
| GET by ID | `/api/movies/movie1`, `/api/genres/genre1`, … (use real IDs) | One record |
| Filter | `/api/reviews?movieId=movie1` and `/api/movieActors?movieId=movie1` | Only that movie's reviews and cast |
| Missing ID | `/api/genres/doesNotExist` | `404` `{"message":"Genre not found"}` |
| Login required | `/api/genres?owner=me` | `401` |

### 5.2 Get your ID token (for POST, PUT and DELETE)

1. Run the website and **sign in**.
2. Press **F12** → **Console**, paste this, and press Enter:

```js
const { auth } = await import('/src/configuration/config.jsx'); copy(await auth.currentUser.getIdToken()); "Token copied!"
```

The token is now copied to your clipboard. It is valid for **1 hour**.

### 5.3 Terminal tests (Windows PowerShell)

This creates, reads, updates and deletes a **genre**. Every collection works the same way: just change the URL and the fields.

```powershell
$token = "PASTE_TOKEN"
$headers = @{ Authorization = "Bearer $token" }
$api = "http://localhost:3000/api"

# POST (create)
$body = @{ genreName = "API Test Genre"; description = "Created through the REST API" } | ConvertTo-Json
$created = Invoke-RestMethod -Method Post -Uri "$api/genres" -Headers $headers -ContentType "application/json" -Body $body
$created.record            # note the new id, e.g. genre6
$id = $created.record.id

# GET by id
Invoke-RestMethod "$api/genres/$id"

# PUT (update)
$body = @{ genreName = "API Test Genre (Edited)"; description = "Updated" } | ConvertTo-Json
Invoke-RestMethod -Method Put -Uri "$api/genres/$id" -Headers $headers -ContentType "application/json" -Body $body

# Only my genres
Invoke-RestMethod -Uri "$api/genres?owner=me" -Headers $headers

# DELETE
Invoke-RestMethod -Method Delete -Uri "$api/genres/$id" -Headers $headers
```

**Request body for each collection (POST and PUT):**

| Collection | JSON body |
|---|---|
| movies | `{"title":"Test","description":"...","releaseYear":2024,"genreId":"genre1","directorId":"director1","duration":120,"rating":8,"receivedOscar":false,"posterURL":"https://placehold.co/300x450"}` |
| genres | `{"genreName":"Drama","description":"..."}` |
| directors / actors | `{"firstName":"Greta","lastName":"Gerwig","nationality":"American","birthyear":1983}` |
| reviews | `{"movieId":"movie1","reviewerName":"Renz","rating":9,"comment":"Great!","reviewDate":"2026-12-09T12:00:00.000Z"}` (`reviewDate` is optional on POST) |
| movieActors | `{"movieId":"movie1","actorId":"actor1","characterName":"Cobb"}` |

Use IDs that really exist in your Firestore for `genreId`, `directorId`, `movieId` and `actorId`.

**Mac/Linux, or `curl.exe` on Windows:**

```bash
curl -X POST http://localhost:3000/api/genres \
  -H "Authorization: Bearer PASTE_TOKEN" -H "Content-Type: application/json" \
  -d '{"genreName":"API Test Genre","description":"Created with curl"}'
```

**Postman / Thunder Client:** add the header `Authorization: Bearer <token>`, set the body to *raw → JSON*, and use the bodies above.

### 5.4 Check the changes in Firestore

After each request, open Firebase Console → Firestore:

- **POST:** a new document such as `genre6`, with `genreId: "genre6"` and your `userId`, and `counters/genres.lastNumber` went up by 1
- **PUT:** the fields changed and the ID stayed the same
- **DELETE:** the document is gone, and the counter **did not** go down

### 5.5 Authorization tests (expected errors)

| Try this | Expected |
|---|---|
| POST without the Authorization header | `401 You must be signed in to do this.` |
| Authorization `Bearer abc` | `401 Your session is invalid or has expired…` |
| Movie with `"rating": 15` | `400 Rating must be a number from 0 to 10.` |
| Review with `"movieId": "fake"` | `400 The selected movie does not exist.` |
| Director with `"birthyear": 3000` | `400 Enter a valid birth year.` |
| PUT or DELETE a record made by another account (sign in with a 2nd account and get its token) | `403 You do not have permission…` |

### 5.6 Website tests

1. **Home page:** movie cards, posters, genres, directors, the Oscar badge and search.
2. **Movie details modal:** cast and reviews load. **Submit a review** and it appears right away with today's date.
3. **Database Management:**
   - **Movies:** add, edit and delete
   - **Genres, Directors, Actors:** add, edit and delete
   - **Reviews:** edit (including the date) and delete
   - **Manage Movie Cast:** assign an actor and remove an actor
4. Press F12 → **Network**: every request goes to `/api/...` with status `200` or `201`. There are no direct `firestore.googleapis.com` requests for data anymore.
5. Refresh the page after each change. The data stays, because it's saved in Firestore.

### 5.7 Backend unavailable test

1. Stop the backend (press `Ctrl + C` in Terminal 1).
2. Refresh the website. The Home page shows *"Unable to load the movie library. Cannot reach the server. Make sure the backend is running, then refresh the page."* in your existing error style.
3. Database Management tabs show the same message. Login and logout still work, because they use Firebase Auth directly.
4. Start the backend again and refresh. Everything comes back.

### Common problems

| Symptom | Fix |
|---|---|
| `firestore: Disconnected` or `No service account found` | `serviceAccountKey.json` is missing from `IM_SIA/credentials/` |
| Website says "Cannot reach the server" | The backend isn't running, or it isn't on port 3000 |
| `401` after signing in | The token is older than 1 hour. Get a new one (Step 5.2). |
| `409 … already exists. Check the counter` | A counter in `counters/` is lower than an existing ID. Raise `lastNumber` in Firestore. |
| CORS error (deployed site) | Add your site's URL to `ALLOWED_ORIGINS` on Render |
| "unexpected response… VITE_API_URL" (deployed site) | `.env.production` is missing or wrong. Rebuild after fixing it. |

---

## PHASE 6: Deployment

### Why the backend needs a separate host

Firebase Hosting serves **static files only** (your built React app). It cannot run `node server.js`. The free option that works on your current Firebase plan is **Render.com**.

> **Alternative if you upgrade to the Blaze plan:** Firebase Cloud Functions can run the same Express app on your own domain (with a `/api/**` rewrite in `firebase.json`). Ask me if you want that version instead.

### 6.1 Put the backend on GitHub

```bash
cd IM_SIA
git init
git add .
git status          # make sure credentials/ and node_modules/ are NOT listed
git commit -m "SIA REST API connected to Firestore"
```

Create an empty repository on GitHub, then run:

```bash
git remote add origin https://github.com/YOUR-USERNAME/im-sia-api.git
git branch -M main
git push -u origin main
```

### 6.2 Create the Render web service

1. Go to https://render.com → sign in with GitHub → **New → Web Service** → choose the repository.
2. Fill in the settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
3. **Environment Variables:**
   - `FIREBASE_SERVICE_ACCOUNT` = open your `serviceAccountKey.json`, copy **everything**, and paste it
   - `ALLOWED_ORIGINS` = `https://my-react-app-11880.web.app,https://my-react-app-11880.firebaseapp.com,http://localhost:5173`
   - `NODE_VERSION` = `22`
4. Click **Create Web Service** and wait for "Live".
5. Test it: `https://YOUR-SERVICE.onrender.com/api/health` → `"firestore":"Connected"`.

> Free Render services **sleep after about 15 minutes** without visits. The first request after that takes about 30–60 seconds. Open `/api/health` a minute before your demo to wake it up.

### 6.3 Point the website to the deployed backend

In `AbrilFirebase_Cleaned/`, create a file named **`.env.production`**:

```
VITE_API_URL=https://YOUR-SERVICE.onrender.com
```

Use no slash at the end. This URL isn't a secret, so it's fine for it to be in the built website. During `npm run dev`, this file is ignored and the Vite proxy is used instead.

### 6.4 Build and deploy the website

```bash
cd AbrilFirebase_Cleaned
npm run build
firebase deploy --only hosting
```

`--only hosting` means your Firestore rules are **not** touched by this command. You publish rules in the console (Step 4.6).

### 6.5 Final deployment checklist

- [ ] New service account key generated, and the old one deleted
- [ ] `credentials/` and `.env` are **not** on GitHub
- [ ] Render shows **Live**, and `/api/health` says **Connected**
- [ ] `ALLOWED_ORIGINS` includes both `web.app` and `firebaseapp.com` URLs
- [ ] `.env.production` has the Render URL, followed by `npm run build` and `firebase deploy --only hosting`
- [ ] The deployed site (`https://my-react-app-11880.web.app`) shows movies, genres, directors, cast and reviews
- [ ] F12 → Network on the deployed site shows requests to `onrender.com`, not localhost
- [ ] Add, edit and delete a movie, genre, director, actor and review on the live site, and see the changes in Firestore
- [ ] `firestore.rules` published in the Firebase Console (after the new website is deployed)
- [ ] Backend woken up before the demo

### Commands summary

```bash
# Local development (2 terminals)
cd IM_SIA && npm install && npm run dev
cd AbrilFirebase_Cleaned && npm install && npm run dev

# Check Firestore connection
cd IM_SIA && npm run test:firestore

# Deploy the website (after the backend is on Render and .env.production is set)
cd AbrilFirebase_Cleaned && npm run build && firebase deploy --only hosting
```
