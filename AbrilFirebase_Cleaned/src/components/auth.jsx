
import { useState, useEffect } from "react";
import { auth, googleProvider } from "../configuration/config";
import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signInWithPopup,
    signOut,
    onAuthStateChanged
} from "firebase/auth";
import "./auth.css";

export const Auth = () => {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [currentUser, setCurrentUser] = useState(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            setCurrentUser(user);
        });

        return () => unsubscribe();
    }, []);

    const SignUp = async () => {
        if (!email || !password) {
            alert("Please enter your email and password.");
            return;
        }

        try {
            setLoading(true);
            await createUserWithEmailAndPassword(auth, email, password);
            alert("Account created successfully!");
        } catch (err) {
            console.error("Sign up error:", err);
            alert(err.message);
        } finally {
            setLoading(false);
        }
    };

    const SignIn = async () => {
        if (!email || !password) {
            alert("Please enter your email and password.");
            return;
        }

        try {
            setLoading(true);
            await signInWithEmailAndPassword(auth, email, password);
            alert("Successfully logged in!");
        } catch (err) {
            console.error("Sign in error:", err);
            alert(err.message);
        } finally {
            setLoading(false);
        }
    };

    // Google Sign In using Popup
    const signInWithGoogle = async () => {
        try {
            setLoading(true);
            await signInWithPopup(auth, googleProvider);
            alert("Successfully logged in with Google!");
        } catch (err) {
            console.error("Google sign in error:", err);
            alert(err.message);
        } finally {
            setLoading(false);
        }
    };

    const logout = async () => {
        try {
            setLoading(true);
            await signOut(auth);

            setCurrentUser(null);
            setEmail("");
            setPassword("");

            alert("Successfully logged out!");
        } catch (err) {
            console.error("Logout error:", err);
            alert("Logout failed: " + err.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="auth-wrapper">
            <div className="auth-header-row">
                <h3 className="auth-title">
                    Movie Hub Account
                </h3>

                {currentUser && (
                    <span className="user-status">
                        ACTIVE: {currentUser.email || "Google User"}
                    </span>
                )}
            </div>

            <div className="auth-controls">
                {!currentUser ? (
                    <>
                        <input
                            className="flash-input"
                            placeholder="Email..."
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />

                        <input
                            className="flash-input"
                            placeholder="Password..."
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />

                        <div className="auth-buttons-grid">
                            <button
                                className="primary-button"
                                onClick={SignUp}
                                disabled={loading}
                            >
                                SIGN UP
                            </button>

                            <button
                                className="primary-button"
                                onClick={SignIn}
                                disabled={loading}
                            >
                                SIGN IN
                            </button>

                            <button
                                className="google-button"
                                onClick={signInWithGoogle}
                                disabled={loading}
                            >
                                Continue with Google
                            </button>
                        </div>
                    </>
                ) : (
                    <div className="auth-buttons-grid">
                        <p>
                            Logged in as: {currentUser.email || "Google User"}
                        </p>

                        <button
                            className="logout-button"
                            onClick={logout}
                            disabled={loading}
                        >
                            {loading ? "LOGGING OUT..." : "LOG OUT"}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};
