const isDevelopment = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const isProduction = !isDevelopment;

let configPromise;

async function getFirebaseConfig() {
  if (!configPromise) {
    configPromise = fetch("/api/firebase-config", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    }).then(async (response) => {
      const config = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(config.error || "Firebase configuration is unavailable.");
      validateConfig(config);
      return config;
    });
  }
  return configPromise;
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
