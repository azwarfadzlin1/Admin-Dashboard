import { initializeFirebaseApp, securityUtils } from "./firebase-config.js?v=20260722-config-fix";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js";
import {
  doc,
  getDoc,
  getFirestore
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js";

const ADMIN_ROLES = new Set(["admin", "superadmin"]);

let auth = null;
let db = null;
let loginSubmissionInProgress = false;
let redirecting = false;

class AdminAccessError extends Error {
  constructor(code) {
    super(code);
    this.name = "AdminAccessError";
    this.code = code;
  }
}

async function initializeFirebase() {
  try {
    if (!securityUtils.validateSecurity()) {
      throw new Error("Security validation failed");
    }

    const app = await initializeFirebaseApp();
    auth = getAuth(app);
    db = getFirestore(app);

    initializeLoginForm();
    showQueryMessage();

    onAuthStateChanged(auth, async (user) => {
      if (!user || loginSubmissionInProgress || redirecting) return;

      try {
        await getAdminProfile(user);
        redirectToDashboard();
      } catch (error) {
        await rejectUnauthorizedSession(error);
      }
    });
  } catch (error) {
    console.error("Failed to initialize Firebase:", error);
    showInitializationError("The secure login service could not be initialized. Please retry.");
  }
}

async function getAdminProfile(user) {
  if (!db || !user?.uid) throw new AdminAccessError("verification-failed");

  const snapshot = await getDoc(doc(db, "admins", user.uid));
  if (!snapshot.exists()) throw new AdminAccessError("not-admin");

  const profile = snapshot.data();
  if (profile.active !== true) throw new AdminAccessError("deactivated");
  if (!ADMIN_ROLES.has(profile.role)) throw new AdminAccessError("invalid-role");

  return { id: snapshot.id, ...profile };
}

function initializeLoginForm() {
  const form = document.getElementById("loginForm");
  const button = document.getElementById("btnLogin");

  if (!form || !button) {
    console.error("Login form elements not found");
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    setMessage();

    const email = document.getElementById("email")?.value.trim();
    const password = document.getElementById("password")?.value;

    if (!email || !password) {
      setMessage("Email and password are required.");
      return;
    }

    if (!isValidEmail(email)) {
      setMessage("Please enter a valid email address.");
      return;
    }

    loginSubmissionInProgress = true;
    button.disabled = true;

    try {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      await getAdminProfile(credential.user);
      redirectToDashboard();
    } catch (error) {
      if (auth?.currentUser) {
        await signOut(auth).catch(() => {});
      }
      setMessage(loginErrorMessage(error));
    } finally {
      loginSubmissionInProgress = false;
      if (!redirecting) button.disabled = false;
    }
  });
}

async function rejectUnauthorizedSession(error) {
  if (auth?.currentUser) {
    await signOut(auth).catch(() => {});
  }
  setMessage(loginErrorMessage(error));
}

function redirectToDashboard() {
  redirecting = true;
  window.location.replace("index.html");
}

function showQueryMessage() {
  const code = new URLSearchParams(window.location.search).get("error");
  if (code) setMessage(adminAccessMessage(code));
}

function setMessage(text = "") {
  const message = document.getElementById("msg");
  if (message) message.textContent = text;
}

function loginErrorMessage(error) {
  if (error instanceof AdminAccessError) return adminAccessMessage(error.code);

  const authMessages = {
    "auth/invalid-credential": "The email or password is incorrect.",
    "auth/user-not-found": "The email or password is incorrect.",
    "auth/wrong-password": "The email or password is incorrect.",
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/user-disabled": "This Firebase account has been disabled.",
    "auth/too-many-requests": "Too many failed attempts. Please try again later."
  };

  return authMessages[error?.code] || "Unable to verify admin access. Please try again.";
}

function adminAccessMessage(code) {
  const messages = {
    "not-admin": "This account is not authorized for admin access.",
    deactivated: "This admin account has been deactivated.",
    "invalid-role": "This account has an invalid admin role. Contact a superadmin.",
    "verification-failed": "Unable to verify admin access. Please try again."
  };
  return messages[code] || messages["verification-failed"];
}

function showInitializationError(message) {
  setMessage(message);
  const button = document.getElementById("btnLogin");
  if (button) button.disabled = true;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

initializeFirebase();
