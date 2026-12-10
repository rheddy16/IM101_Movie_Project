// Protects routes: the request must carry a valid Firebase ID token.
// Header format:  Authorization: Bearer <idToken>
// (Get the idToken by calling POST /api/auth/login.)
require("../configuration/firebaseconfig"); // makes sure firebase-admin is initialised first
const { getAuth } = require("firebase-admin/auth");

async function verifyUser(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ message: "Authentication required" });
    req.user = await getAuth().verifyIdToken(token); // req.user.uid / req.user.email
    next();
  } catch (_error) {
    return res.status(401).json({ message: "Invalid or expired Firebase token" });
  }
}

module.exports = verifyUser;
