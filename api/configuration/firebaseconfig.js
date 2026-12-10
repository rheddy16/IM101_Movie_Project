const {initializeApp, cert} = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");


const serviceAccount = require("../credentials/serviceAccountKey.json");

const app = initializeApp({
    credential: cert(serviceAccount)
});

const db = getFirestore(app);

module.exports = db;
