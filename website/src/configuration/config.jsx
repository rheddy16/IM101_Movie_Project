// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";


// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCaVXshUs1HhX6ZZ7JuElt0abQAoX3QAh4",
  authDomain: "fir-blancaflor.firebaseapp.com",
  projectId: "fir-blancaflor",
  storageBucket: "fir-blancaflor.firebasestorage.app",
  messagingSenderId: "417651018963",
  appId: "1:417651018963:web:c6648e040588ce99fa9826",
  measurementId: "G-90WV6E8NMQ"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getFirestore(app);
