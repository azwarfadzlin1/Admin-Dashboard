<div align="center">

# UniMove Admin

### A calm, programme-level view of campus fitness participation.

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Firebase](https://img.shields.io/badge/Firebase-Auth_%2B_Firestore-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![Security](https://img.shields.io/badge/Security-admin--gated-0f766e)](SECURITY.md)

</div>

UniMove Admin helps university programme administrators understand adoption, activity trends, challenge performance, and college-level participation without turning student fitness into a surveillance feed.

## Capabilities

- Participation health and activity trends
- Student and college-level programme summaries
- Challenge funnels and performance signals
- Administrative reporting and exports
- Firebase Authentication with explicit admin-role checks
- Server-side, authenticated AI summaries using aggregate metrics

## Run locally

```bash
npm install
copy .env.example .env.local
npm start
```

Populate `.env.local` with your own restricted Firebase web configuration and server-side Gemini key, then open `http://127.0.0.1:4174/`.

The Firebase client configuration is delivered at runtime and is not committed. The Gemini key remains server-side. The AI endpoint requires a current Firebase ID token, an active `admins/{uid}` role document, and passes a per-user rate limit.

## Production checklist

- Deploy and test `firestore-security-rules-production.rules`.
- Restrict the Firebase API key to the required APIs and authorized web origins.
- Configure the first superadmin as described in `docs/SECURITY-IMPLEMENTATION.md`.
- Use HTTPS, a managed secret store, App Check, and quota alerts.
- Run `npm audit` and the repository secret scan before every release.

## Related projects

- [UniMove](https://github.com/azwarfadzlin1/UniMove) — Android campus fitness application
- [UniMove Wearable](https://github.com/azwarfadzlin1/UniMove_Wearable) — Wear OS companion
