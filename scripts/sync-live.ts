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
import { FieldValue, getFirestore } from "firebase-admin/firestore";

config({ path: ".env.local" });
config({ path: ".env" });

import {
  DEFAULT_FAQS,
  DEFAULT_SERVICES,
  DEFAULT_SETTINGS,
  DEFAULT_TESTIMONIALS,
} from "../src/lib/cms/defaults";
import { C, DEFAULT_BRANCH_ID, SETTINGS_DOC_ID } from "../src/lib/firebase/collections";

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

/** Existing services whose price or options changed. Only these fields are written. */
const SERVICES_WITH_NEW_PRICING = [
  "botox",
  "dermal-fillers",
  "prp-therapy",
  "hydrafacial",
  "microneedling",
  "meso-treatments",
  "q-switch-laser",
  "pico-laser",
  "laser-hair-removal",
  "pigmentation-treatment",
  "hair-restoration",
  "body-contouring",
  "mole-removal",
  "iv-drips",
];

/** Testimonials that were placeholders rather than real reviews. */
const PLACEHOLDER_TESTIMONIALS = ["r1", "r2", "r3", "r4", "r5", "r6", "t1", "t2", "t3", "t4", "t5", "t6"];

/** FAQ whose answer mentioned the old hours. */
const HOURS_FAQ_ID = "f10";

let changes = 0;

function same(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function show(label: string, before: unknown, after: unknown) {
  changes += 1;
  const fmt = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  console.log(`  ${label}`);
  if (before !== undefined) console.log(`      was: ${fmt(before)}`);
  console.log(`      now: ${fmt(after)}`);
}

async function update(ref: FirebaseFirestore.DocumentReference, data: Record<string, unknown>) {
  if (APPLY) await ref.set({ ...data, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

async function syncSettings() {
  console.log("\nClinic settings");
  const ref = db.collection(C.settings).doc(SETTINGS_DOC_ID);
  const current = (await ref.get()).data() ?? {};
  const wanted = {
    googleRating: DEFAULT_SETTINGS.googleRating,
    googleReviewCount: DEFAULT_SETTINGS.googleReviewCount,
    openingHours: DEFAULT_SETTINGS.openingHours,
  };
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(wanted)) {
    if (!same(current[key], value)) {
      show(key, current[key], value);
      patch[key] = value;
    }
  }
  if (Object.keys(patch).length) await update(ref, patch);

  const branch = db.collection(C.branches).doc(DEFAULT_BRANCH_ID);
  const branchData = (await branch.get()).data();
  if (branchData && !same(branchData.openingHours, wanted.openingHours)) {
    show("branch openingHours", branchData.openingHours, wanted.openingHours);
    await update(branch, { openingHours: wanted.openingHours });
  }
}

async function syncServices() {
  console.log("\nTreatments");
  for (const service of DEFAULT_SERVICES) {
    const { id, ...data } = service;
    const ref = db.collection(C.services).doc(id);
    const snap = await ref.get();

    if (!snap.exists) {
      show(`NEW treatment: ${service.name}`, undefined, `/services/${service.slug}`);
      if (APPLY) {
        await ref.set({
          ...data,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      continue;
    }

    if (!SERVICES_WITH_NEW_PRICING.includes(id)) continue;

    const current = snap.data() ?? {};
    const patch: Record<string, unknown> = {};
    for (const key of ["price", "priceOnConsultation", "variants"] as const) {
      if (!same(current[key], data[key])) {
        show(`${service.name} - ${key}`, current[key], data[key]);
        patch[key] = data[key] ?? null;
      }
    }
    if (Object.keys(patch).length) await update(ref, patch);
  }
}

async function syncTestimonials() {
  console.log("\nTestimonials");
  for (const id of PLACEHOLDER_TESTIMONIALS) {
    const ref = db.collection(C.testimonials).doc(id);
    const snap = await ref.get();
    if (snap.exists && snap.data()?.isVisible !== false) {
      show(`hide placeholder: ${snap.data()?.authorName}`, true, false);
      await update(ref, { isVisible: false });
    }
  }
  for (const testimonial of DEFAULT_TESTIMONIALS) {
    const { id, ...data } = testimonial;
    const ref = db.collection(C.testimonials).doc(id);
    if (!(await ref.get()).exists) {
      show(`add Google review: ${testimonial.authorName}`, undefined, testimonial.body.slice(0, 70) + "...");
      if (APPLY) {
        await ref.set({ ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      }
    }
  }
}

async function syncFaq() {
  console.log("\nFAQ");
  const faq = DEFAULT_FAQS.find((f) => f.id === HOURS_FAQ_ID);
  if (!faq) return;
  const ref = db.collection(C.faqs).doc(HOURS_FAQ_ID);
  const current = (await ref.get()).data();
  if (current && !same(current.answer, faq.answer)) {
    show(`"${faq.question}"`, current.answer, faq.answer);
    await update(ref, { answer: faq.answer });
  }
}

async function main() {
  console.log(`\nProject: ${projectId}`);
  console.log(APPLY ? "Applying changes..." : "Dry run - nothing will be written. Add --apply to make these changes.");

  await syncSettings();
  await syncServices();
  await syncTestimonials();
  await syncFaq();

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
