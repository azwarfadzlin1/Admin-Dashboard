# Security Policy

Report vulnerabilities privately to the repository owner. Do not place user records, authentication tokens, API keys, screenshots of private dashboards, or precise fitness/location data in public issues.

## Deployment boundary

Publishing this source code does not make a deployment secure. Production deployments require tested Firestore rules, restricted Firebase keys, HTTPS, App Check, quota monitoring, and server-side secret storage.

Never commit `.env.local`, service-account JSON, private keys, or exported production data. Rotate any credential that enters Git history.
