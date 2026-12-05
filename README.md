# TailorPro

TailorPro is an owner-authenticated tailoring business application built with React and Vite. It supports Firebase Authentication with Cloud Firestore, or Supabase Auth with Postgres and private Storage. Choose the backend explicitly with `VITE_DATA_REPOSITORY`; the application does not fall back to LocalStorage or sample data if cloud configuration, authentication, network access, or access policies prevent an operation.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_DATA_REPOSITORY=firestore` and provide the Firebase web app values to use the existing Firebase workspace, or follow the Supabase setup below.
3. Start the app with `npm run dev`.

The `VITE_FIREBASE_*` values are public Firebase web-app configuration, not administrative credentials. Never put service-account keys or other private credentials in Vite environment variables.

The app requires a pre-provisioned owner account to sign in and does not provide public registration. With Firestore selected, it uses the fixed business path in `src/services/firebase/firebaseFirestore.js` and checks ownership through Firestore Rules. With Supabase selected, it uses the configured business ID and Postgres row-level security.

## Supabase setup and Firebase migration

1. Create a Supabase project and an owner account in Supabase Auth. TailorPro does not expose public registration.
2. Run supabase/migrations/202612050001_tailorpro_supabase.sql in the Supabase SQL editor. This creates the relational schema, owner-only row policies, atomic workspace save RPC, and the private order-photos bucket.
3. If setting up a new workspace without importing Firebase data, insert a row in public.businesses with the owner’s Supabase Auth UUID. The migration file includes a commented SQL example. For a Firebase import, the migration script creates this row when needed.
4. Set VITE_DATA_REPOSITORY=supabase, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and VITE_SUPABASE_BUSINESS_ID in .env.local. The browser key must be the publishable/anon key; never put the service-role key in a VITE_ variable.
5. Run npm run dev, sign in with the Supabase owner account, and check the workspace before switching the production build to Supabase.

The order form supports garment quantities, fabric details, remarks, and up to 20 garment items. Order details and order-list rows provide a per-order A4 PDF download. The PDF includes customer/order details, linked measurements, payment status and history, and the private measurement photo when one is attached.

The Firebase migration script defaults to a read-only dry run. Set server-only settings from .env.example, including Firebase Admin credentials through GOOGLE_APPLICATION_CREDENTIALS, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_OWNER_UID, then run:

    npm run migrate:firebase-to-supabase -- --dry-run
    npm run migrate:firebase-to-supabase -- --confirm

The confirmed import requires an empty Supabase workspace, verifies record IDs, garment-item counts, and photo SHA-256 checksums, and leaves Firebase records and photos untouched. Keep the Firebase project and its backups until you have reviewed the imported workspace and confirmed the application works with the Supabase owner account. No production migration is run by installing or building the app.

## Data safety and backups

LocalStorage is not read, modified, deleted, or migrated by the active application. Any previously saved browser data remains untouched. Firebase and Supabase workspaces support JSON backup and validated restore through the existing TailorPro backup workflow. Restore is never automatic on login.

Cloud restore requires validation and owner confirmation. Firestore also preflights transaction/write limits and rejects an operation it cannot safely commit; Supabase applies each workspace replacement through its atomic save RPC.

## Tests and build

```sh
npm test
npm run test:firestore-rules
npm run test:storage-rules
npm run lint
npm run build
```

`npm run test:firestore-rules` runs the application’s Rules and repository integration tests against the local Firestore Emulator. `npm run test:storage-rules` verifies owner-only measurement-photo uploads and reads against the local Firestore and Storage Emulators. These tests do not access or modify production Firebase data.

## Supabase deployment checklist

1. Run the Supabase migration only in the intended project, create its owner account, and provision the matching business row or complete the verified Firebase import.
2. Set VITE_DATA_REPOSITORY=supabase and the Supabase URL, publishable/anon key, and business ID in the build environment. Keep the service-role key in server-only migration settings.
3. Run the tests and production build, deploy dist/, then check owner sign-in, reads/writes, photo upload/replacement/preview, and order PDF download in the deployed app.
4. Keep Firebase data and credentials available until the imported records and photos have been reviewed and the owner has accepted the Supabase workspace.

## Firebase deployment checklist

1. Provide the browser settings for the selected backend (`VITE_DATA_REPOSITORY=firestore` with `VITE_FIREBASE_*`, or `VITE_DATA_REPOSITORY=supabase` with `VITE_SUPABASE_*`) to the build environment. Vite embeds these values at build time.
2. Run the tests and production build above.
3. Review both `firestore.rules` and `storage.rules` against the production business path and owner document, then run both emulator test suites.
4. Confirm the pre-provisioned owner document and owner UID in the Firebase Console without changing ownership.
5. Compare the reviewed Rules source with the currently deployed Rules. Rules deployment is a separate, manual action; this project does not deploy Rules automatically. When approved, the Firebase CLI command is:

   ```sh
   firebase deploy --only firestore:rules,storage --project tailorpro-dev-802c2
   ```

6. Configure Cloud Storage bucket CORS for the app origins in `cors.json` before using the authenticated `getBlob()` preview. Replace the production-domain placeholder with the exact deployed origin, then apply the file to the configured bucket:

   ```sh
   gcloud storage buckets update gs://tailorpro-dev-802c2.firebasestorage.app --cors-file=cors.json
   ```

7. On the first Storage Rules deployment, approve Firebase's cross-service Rules permission prompt so Storage Rules can read the owner document from Firestore. Then confirm the hosting provider serves the built `dist/` output over HTTPS and that the production domain is authorized in Firebase Authentication.
8. Test owner login and read/write operations using a dedicated test record or an approved production-safe procedure. Do not test by importing data or creating records in the business workspace without authorization.

Production Rules are not verified or changed by a local emulator test. If deployed Rules differ from `firestore.rules`, Firestore may reject application writes; TailorPro displays the failure and does not save to a local repository instead.
