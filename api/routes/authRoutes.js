const express = require("express");
const router = express.Router();

// Firebase Authentication email/password sign-in through the Identity Toolkit REST API.
// Needs FIREBASE_WEB_API_KEY in api/.env
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Email and password are required." });
    }

    const apiKey = (process.env.FIREBASE_WEB_API_KEY || "").trim();
    if (!apiKey) {
      return res.status(503).json({ message: "Login is not configured. Set FIREBASE_WEB_API_KEY in api/.env" });
    }

    const firebaseResponse = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password, returnSecureToken: true }),
      }
    );

    const data = await firebaseResponse.json().catch(() => ({}));
    if (!firebaseResponse.ok) {
      const code = data?.error?.message || "AUTHENTICATION_FAILED";
      const status = code === "TOO_MANY_ATTEMPTS_TRY_LATER" ? 429 : 401;
      return res.status(status).json({ message: "Invalid email or password.", code });
    }

    return res.json({
      message: "Login successful",
      uid: data.localId,
      email: data.email,
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      expiresIn: data.expiresIn,
    });
  } catch (error) {
    console.error("Auth login error:", error.message);
    return res.status(502).json({ message: "Unable to contact Firebase Authentication." });
  }
});

module.exports = router;
