/**
 * Brings the live Firestore content in line with src/lib/cms/defaults.ts for
 * the December 2026 updates: opening hours, Google rating, treatment prices,
 * new treatments and real Google reviews.
 *
 *   npm run sync-live             show what would change (writes nothing)
 *   npm run sync-live -- --apply  make the changes
 *
 * Unlike `npm run seed`, this touches only the fields listed below, so other
 * edits made in the admin are left alone. Old testimonials are hidden, not
 * deleted, so they can be restored from Admin -> Website -> Testimonials.
 *
 * Credentials: the same service account values as the seed script
 * (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY in
 * .env.local), or Application Default Credentials (`gcloud auth
 * application-default login`) with FIREBASE_PROJECT_ID set.
 */

import { config } from "dotenv";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

config({ path: ".env.local" });
config({ path: ".env" });

import { hidePlaceholderTestimonials, runGoogleProfileSync } from "../src/server/migrations/google-profile-sync";

const APPLY = process.argv.includes("--apply");
const projectId = process.env.FIREBASE_PROJECT_ID ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

if (!projectId) {
  console.error("\nSet FIREBASE_PROJECT_ID in .env.local first.\n");
  process.exit(1);
}

if (!getApps().length) {
  initializeApp({
    credential: clientEmail && privateKey ? cert({ projectId, clientEmail, privateKey }) : applicationDefault(),
    projectId,
  });
}

const db = getFirestore();

async function main() {
  console.log(`\nProject: ${projectId}`);
  console.log(APPLY ? "Applying changes..." : "Dry run - nothing will be written. Add --apply to make these changes.");

  const log = (line: string) => console.log(line);
  const changes =
    (await runGoogleProfileSync(db, { apply: APPLY, log })) +
    (await hidePlaceholderTestimonials(db, { apply: APPLY, log }));

  console.log(
    `\n${changes} change${changes === 1 ? "" : "s"} ${APPLY ? "applied" : "found"}.` +
      (APPLY
        ? "\nPages refresh within an hour, or immediately after you press Save on any page in Admin -> Settings.\n"
        : "\n"),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
