const isDevelopment = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const isProduction = !isDevelopment;

let configPromise;

async function getFirebaseConfig() {
  if (!configPromise) {
    configPromise = loadFirebaseConfig();
  }
  return configPromise;
}

async function loadFirebaseConfig() {
  const errors = [];
  const endpoints = ["/__/firebase/init.json", "/api/firebase-config"];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("Response was not JSON");
      }

      const config = await response.json();
      validateConfig(config);
      return config;
    } catch (error) {
      errors.push(`${endpoint}: ${error.message}`);
    }
  }

  throw new Error(`Firebase configuration is unavailable (${errors.join("; ")}).`);
}

function validateConfig(config) {
  const requiredFields = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"];
  for (const field of requiredFields) {
    if (!config[field]) throw new Error(`Firebase configuration is missing ${field}.`);
  }
  if (!config.authDomain.endsWith(".firebaseapp.com")) {
    throw new Error("Firebase authDomain is invalid.");
  }
}

export async function initializeFirebaseApp() {
  const [{ initializeApp }, config] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js"),
    getFirebaseConfig()
  ]);
  return initializeApp(config);
}

export const securityUtils = {
  isDevelopment,
  isProduction,
  isSecureContext: () => window.isSecureContext,
  validateSecurity() {
    if (isProduction && !window.isSecureContext) {
      console.warn("A secure HTTPS context is required in production.");
      return false;
    }
    return true;
  }
};
