const http = require("http");
const fs = require("fs");
const path = require("path");

const PUBLIC_DIR = path.join(__dirname, "public");
const ENV_PATH = path.join(__dirname, ".env.local");
const FIREBASE_RC_PATH = path.join(__dirname, ".firebaserc");
const MAX_BODY_BYTES = 64 * 1024;
const AI_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const AI_RATE_LIMIT_MAX_REQUESTS = 8;
const aiRequestsByUser = new Map();
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' https://www.gstatic.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY"
};
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

loadLocalEnv();
const PORT = Number(process.env.PORT || 4174);

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

    if (url.pathname === "/api/ai-insight") {
      await handleAiInsight(request, response);
      return;
    }

    if (url.pathname === "/api/firebase-config") {
      await handleFirebaseConfig(request, response);
      return;
    }

    await serveStaticFile(url.pathname, response);
  } catch (error) {
    console.error("Server error:", error);
    sendJson(response, error.statusCode || 500, {
      error: error.statusCode ? error.message : "Internal server error."
    });
  }
});

server.listen(PORT, () => {
  console.log(`UniMove dashboard server running at http://127.0.0.1:${PORT}/index.html`);
});

function loadLocalEnv() {
  if (!fs.existsSync(ENV_PATH)) return;

  const envFile = fs.readFileSync(ENV_PATH, "utf8");
  envFile.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) return;

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  });
}

async function handleAiInsight(request, response) {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  const admin = await requireAdmin(request);
  enforceAiRateLimit(admin.uid);

  loadLocalEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(response, 503, { error: "AI insight is not configured." });
    return;
  }

  const metrics = validateMetrics(await readJsonBody(request));
  const insight = await generateGeminiInsight(apiKey, metrics);
  sendJson(response, 200, { insight });
}

async function handleFirebaseConfig(request, response) {
  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  loadLocalEnv();
  const config = await resolveFirebaseClientConfig();
  if (!config) {
    sendJson(response, 503, { error: "Firebase client configuration is not configured." });
    return;
  }

  sendJson(response, 200, config);
}

async function resolveFirebaseClientConfig() {
  const environmentConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID
  };

  if (isCompleteFirebaseConfig(environmentConfig)) return environmentConfig;

  const projectId = environmentConfig.projectId || readDefaultFirebaseProjectId();
  if (!/^[a-z0-9][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId || "")) return null;

  try {
    const hostedConfigResponse = await fetch(`https://${projectId}.firebaseapp.com/__/firebase/init.json`, {
      headers: { Accept: "application/json" }
    });
    if (!hostedConfigResponse.ok) return null;
    const hostedConfig = await hostedConfigResponse.json();
    return isCompleteFirebaseConfig(hostedConfig) && hostedConfig.projectId === projectId ? hostedConfig : null;
  } catch (error) {
    console.error("Unable to load the Firebase Hosting client configuration:", error.message);
    return null;
  }
}

function isCompleteFirebaseConfig(config) {
  const requiredFields = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"];
  return requiredFields.every((field) => Boolean(config?.[field]));
}

function readDefaultFirebaseProjectId() {
  try {
    const firebaseRc = JSON.parse(fs.readFileSync(FIREBASE_RC_PATH, "utf8"));
    return firebaseRc?.projects?.default || "";
  } catch {
    return "";
  }
}

async function requireAdmin(request) {
  const authorization = String(request.headers.authorization || "");
  if (!authorization.startsWith("Bearer ")) {
    throw createHttpError(401, "Authentication required.");
  }

  loadLocalEnv();
  const idToken = authorization.slice(7);
  const apiKey = process.env.FIREBASE_API_KEY;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) throw createHttpError(503, "Firebase authentication is not configured.");

  const identityResponse = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );
  const identity = await identityResponse.json().catch(() => ({}));
  const uid = identity?.users?.[0]?.localId;
  if (!identityResponse.ok || !uid) throw createHttpError(401, "Invalid or expired authentication token.");

  const adminResponse = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/admins/${encodeURIComponent(uid)}`,
    { headers: { Authorization: `Bearer ${idToken}` } }
  );
  const adminDocument = await adminResponse.json().catch(() => ({}));
  const active = adminDocument?.fields?.active?.booleanValue;
  const role = adminDocument?.fields?.role?.stringValue;
  if (!adminResponse.ok || active !== true || !["admin", "superadmin"].includes(role)) {
    throw createHttpError(403, "Administrator access required.");
  }
  return { uid, role };
}

function enforceAiRateLimit(uid) {
  const now = Date.now();
  const recent = (aiRequestsByUser.get(uid) || []).filter((timestamp) => now - timestamp < AI_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= AI_RATE_LIMIT_MAX_REQUESTS) {
    throw createHttpError(429, "Too many requests. Try again shortly.");
  }
  recent.push(now);
  aiRequestsByUser.set(uid, recent);
}

function validateMetrics(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw createHttpError(400, "Metrics must be a JSON object.");
  }
  const serialized = JSON.stringify(value);
  if (serialized.length > 20_000) {
    throw createHttpError(400, "Metrics payload is too large.");
  }
  return value;
}

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("Request body is too large.");
    }
    chunks.push(chunk);
  }

  const rawBody = Buffer.concat(chunks).toString("utf8");
  return rawBody ? JSON.parse(rawBody) : {};
}

async function generateGeminiInsight(apiKey, metrics) {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = [
    "You are an admin insight assistant for a university student movement app.",
    "Write one concise dashboard insight for student life in 2 to 3 sentences.",
    "Be factual, direct, and action-oriented.",
    "Use only the aggregate metrics provided. Do not invent data.",
    "Do not mention AI, the model, prompts, JSON, or implementation details.",
    "Return JSON only with these string fields: headline, summary, action.",
    "",
    JSON.stringify(metrics, null, 2)
  ].join("\n");

  const geminiResponse = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 220,
        responseMimeType: "application/json"
      }
    })
  });

  const data = await geminiResponse.json().catch(() => ({}));
  if (!geminiResponse.ok) {
    const message = data?.error?.message || "Gemini request failed.";
    throw new Error(message);
  }

  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const parsed = parseGeminiJson(rawText);
  const parts = [parsed.headline, parsed.summary, parsed.action]
    .map((part) => String(part || "").trim())
    .filter(Boolean);

  return parts.length ? parts.join(" ") : rawText.trim();
}

function parseGeminiJson(rawText) {
  try {
    return JSON.parse(rawText);
  } catch {
    const match = rawText.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : {};
  }
}

async function serveStaticFile(pathname, response) {
  const decodedPath = decodeURIComponent(pathname);
  const requestedPath = decodedPath === "/" ? "/index.html" : decodedPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));

  const relativePath = path.relative(PUBLIC_DIR, filePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    response.end(content);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}
