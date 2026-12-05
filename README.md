Warning: fs was declared with const; use let for reassignable variables.
# TailorPro

TailorPro is an owner-only tailoring business app. The active application uses Supabase Auth, PostgreSQL, private Supabase Storage, and row-level security. The production app does not import Firebase. Firebase SDKs and rules remain in development/rollback files until Supabase is validated; they are not production dependencies.

## Local setup

1. Install dependencies with npm install.
2. Copy .env.example to .env.local.
3. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for the Supabase project.
4. Start the app with npm run dev.

Create the owner through the Supabase dashboard. Public signup is not exposed. The owner auth.users.id must be provisioned into public.tailorpro_businesses before login can open a workspace. Apply the schema migration first, then provision a workspace with SQL using the actual owner UUID and studio name:

    insert into public.tailorpro_businesses (owner_uid, name)
    values ('<owner-auth-user-uuid>', '<studio-name>');

The in-app setup form then stores business settings. Staff remain business records and are not login accounts. For a fresh, empty install, provision the business row with the SQL above. For an existing Firebase import, do not create a business row first: the importer creates it in its atomic database import after checking the destination is empty.

## Supabase schema and security

Apply the versioned SQL in supabase/migrations/. It creates UUID-backed tailorpro_* tables for businesses/profiles, customers, measurement history, orders/items, order measurement photos, payments, staff, inventory, and business settings. Money uses numeric(14,2). RLS is enabled on every application table. Authenticated clients receive read access only; writes go through owner-checked transactional RPCs. Measurement and payment history are append-only.

The migration creates the private order-measurement-photos bucket. Objects use businesses/{business_uuid}/orders/{order_uuid}/measurement/{file} paths, are restricted by owner and linked-order policies, and are downloaded through authenticated Storage calls. Uploads accept JPG, PNG, or WEBP up to 10 MB. The app stores paths and file metadata in PostgreSQL; it never uses public photo URLs or the service-role key in browser code.

## Firebase data migration and rollback

The migration runner is separate from the app. It defaults to a dry run, never deletes or changes Firebase data, requires --confirm to write to Supabase, and aborts if the destination is not empty. Configure these values locally in the shell that runs the importer; do not put them in .env.local or share them in chat:

- GOOGLE_APPLICATION_CREDENTIALS
- FIREBASE_PROJECT_ID
- FIREBASE_STORAGE_BUCKET
- FIREBASE_BUSINESS_ID
- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY (server only)
- SUPABASE_OWNER_UID (UUID of the pre-created Supabase Auth owner)

The Firebase service account needs read access to the selected Firestore business and its Storage objects. The Supabase service-role key is only used by the local migration process. Run npm run migrate:firebase -- --dry-run to inspect counts and validation. After reviewing the dry-run report and confirming the destination, run npm run migrate:firebase -- --confirm. The importer preserves legacy IDs for mapping, generates database UUIDs, transfers only order photos linked to valid orders, checks record relationships and photo checksums, and writes a redacted report with counts. It includes exact staged object paths only if Storage cleanup fails before the database import. A failure after the database commit requires manual review; the Firebase source remains unchanged for rollback.

Keep the Firebase project and this repository's Firebase rules/configuration available until Supabase Auth, RLS, all modules, photos, and PDFs have been verified. Do not point production traffic at Supabase before validation. The migration command does not deploy SQL, change Vercel settings, or modify production Firebase.

## Orders, photos, and PDFs

Order creation, payment accounting, status transitions, measurement history, backup export/restore, dashboard calculations, and PDF generation remain in the existing app flow. PDFs use the configured currency and can include a securely retrieved measurement photo. Photo replacements upload and link the new object before cleaning up the old object. Deleting an order removes its linked photo after the database operation; if Storage cleanup fails, the app reports the exact private object path for owner cleanup.

JSON backups do not contain image bytes. A backup restore cannot recreate a photo object; the migration runner is required to move Firebase photos. A restore that would drop or replace linked private photo metadata is rejected.

## Local verification

Run npm test, npm run lint, and npm run build. With Supabase CLI and Docker or Podman installed, start a local Supabase stack, reset the local database to apply migrations, and run npm run test:supabase for the pgTAP RLS checks. Local checks do not verify production Auth, RLS, Storage, or deployed environment variables.

## Deployment configuration

Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the Vercel build environment. Keep SUPABASE_SERVICE_ROLE_KEY out of Vite and client variables; it is only used in a protected environment that runs the one-time migration. Configure Supabase Auth allowed redirect URLs for the deployed origin and /login.

Production deployment, real Firebase data transfer, and live photo verification remain pending until local credentials and project access are configured and production checks pass.
