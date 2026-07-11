# UniMove Admin Access

UniMove keeps Firebase Authentication for identity and uses a protected Firestore document for dashboard authorization.

## Authorization model

Each authorized administrator has a document at `admins/{uid}`, where `{uid}` is the Firebase Authentication user UID.

Required fields:

```text
email: "admin@example.com"
name: "Admin Name"
role: "admin" | "superadmin"
active: true
createdAt: Firestore timestamp
```

Access is granted only when the document exists, `active` is exactly `true`, and `role` is exactly `admin` or `superadmin`.

- `admin`: can load the dashboard and perform standard admin operations permitted by Firestore rules.
- `superadmin`: also controls admin documents and operations explicitly restricted to superadmins.
- Missing, inactive, or invalid-role documents are rejected and the Firebase session is signed out.

The browser check improves the login flow, but Firestore Security Rules are the enforcement boundary. A user cannot gain admin permissions by changing frontend JavaScript.

## First superadmin bootstrap

Create the first role document manually in Firebase Console. This is required because the rules intentionally allow only an existing superadmin to create or modify other admin documents.

1. Create the Firebase Authentication account or locate the existing account.
2. Copy its UID from Firebase Authentication.
3. In Firestore, create `admins/{UID}` with:

```text
email: the account email
name: the administrator display name
role: superadmin
active: true
createdAt: current timestamp
```

4. Deploy the updated Firestore rules.
5. Sign in through the admin login page and verify the dashboard loads.

Create the first document before tightening production rules when possible, and keep Firebase Console available for recovery.

## Login and dashboard behavior

- Firebase Auth validates the email and password.
- The login page reads only the signed-in user's own `admins/{uid}` document.
- The dashboard repeats the same authorization check before any dashboard collection is queried.
- Unauthorized and inactive accounts are signed out and returned to login with a specific message.
- Firebase Auth accounts are never deleted from frontend code.

## Firestore rule behavior

- A signed-in user can read only their own admin document unless they are a superadmin.
- Only a superadmin can list, create, update, or delete admin documents.
- Existing student-owned writes remain available under their owner rules.
- Operations previously guarded by `isAdmin()` or `isSuperAdmin()` now require an active role document.

## Deployment checklist

- [ ] Create and verify the first `admins/{uid}` superadmin document.
- [ ] Deploy `firestore-security-rules-production.rules`.
- [ ] Deploy the updated hosting files.
- [ ] Confirm an active admin can sign in.
- [ ] Confirm an active superadmin can sign in.
- [ ] Confirm a normal authenticated student is rejected.
- [ ] Confirm an inactive admin is rejected.
- [ ] Confirm an invalid or missing role is rejected.
- [ ] Confirm Firebase Auth accounts remain intact after authorization failures.

## Recovery

If all administrators lose access, use Firebase Console or a trusted server-side Admin SDK process to repair the appropriate `admins/{uid}` document. Do not add a public bootstrap path or frontend role-writing bypass.
