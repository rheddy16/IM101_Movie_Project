import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyAyXk-GyWSuXvY1FmW4Jhkg7R8tf42gSYs",
  authDomain: "my-react-app-11880.firebaseapp.com",
  projectId: "my-react-app-11880",
  storageBucket: "my-react-app-11880.firebasestorage.app",
  messagingSenderId: "21422962485",
  appId: "1:21422962485:web:e9f2651826cf9009777e7c",
  measurementId: "G-TME15MBB2S"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider  = new GoogleAuthProvider();
export const db = getFirestore(app);