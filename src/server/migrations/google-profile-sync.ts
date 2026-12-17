/**
 * December 2026 content update: brings Firestore in line with
 * src/lib/cms/defaults.ts for opening hours, the Google rating, treatment
 * prices, new treatments and real Google reviews.
 *
 * Only the fields listed here are written, so other admin edits are kept.
 * Placeholder testimonials are hidden, not deleted.
 *
 * Used by scripts/sync-live.ts (by hand) and src/instrumentation.ts (once,
 * automatically, on the first server start after deploy). Kept free of
 * "server-only" so the script can import it outside Next.js.
 */

import { FieldValue, type DocumentReference, type Firestore } from "firebase-admin/firestore";

import {
  DEFAULT_FAQS,
  DEFAULT_SERVICES,
  DEFAULT_SETTINGS,
  DEFAULT_TESTIMONIALS,
} from "@/lib/cms/defaults";
import { C, DEFAULT_BRANCH_ID, SETTINGS_DOC_ID } from "@/lib/firebase/collections";

export const GOOGLE_SYNC_MIGRATION_ID = "2026-12-google-profile-sync";

interface SyncOptions {
  apply: boolean;
  log?: (line: string) => void;
}

export async function runGoogleProfileSync(db: Firestore, { apply, log = () => {} }: SyncOptions) {
  let changes = 0;
  const APPLY = apply;
  const console = { log };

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

  async function update(ref: DocumentReference, data: Record<string, unknown>) {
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


  await syncSettings();
  await syncServices();
  await syncTestimonials();
  await syncFaq();
  return changes;
}

/** Names used by the placeholder testimonials, including later admin renames. */
const PLACEHOLDER_NAMES = new Set([
  "Ayesha Rahman", "Sara Tariq", "Sara", "Fatima Hassan", "Zara Malik", "Noor Sheikh", "Maha Khan",
  "Mahnoor A.", "Zainab K.", "Fatima R.", "Hassan M.", "Ayesha S.", "Sana T.",
]);

export const HIDE_PLACEHOLDERS_MIGRATION_ID = "2026-12-hide-placeholder-reviews";

/**
 * Hides placeholder testimonials matched by name, for records whose IDs
 * differ from the seeded ones, and makes sure the real Google reviews are
 * present and visible.
 */
export async function hidePlaceholderTestimonials(db: Firestore, { apply, log = () => {} }: SyncOptions) {
  let changes = 0;
  const real = new Set(DEFAULT_TESTIMONIALS.map((t) => t.id));
  const visible = await db.collection(C.testimonials).where("isVisible", "==", true).get();
  for (const doc of visible.docs) {
    const name = String(doc.get("authorName") ?? "").trim();
    if (!real.has(doc.id) && PLACEHOLDER_NAMES.has(name)) {
      changes += 1;
      log(`  hide placeholder: ${name} (${doc.id})`);
      if (apply) await doc.ref.set({ isVisible: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  }
  for (const testimonial of DEFAULT_TESTIMONIALS) {
    const { id, ...data } = testimonial;
    const ref = db.collection(C.testimonials).doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      changes += 1;
      log(`  add Google review: ${testimonial.authorName}`);
      if (apply) await ref.set({ ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    }
  }
  return changes;
}

export const TREATMENT_IMAGES_MIGRATION_ID = "2026-12-new-treatment-images";

/** Placeholder images the five new treatments started with. */
const PLACEHOLDER_COVERS: Record<string, string> = {
  "medi-facial": "/images/services/hydrafacial-2.webp",
  "bb-glow": "/images/services/skin-rejuvenation.webp",
  "dark-circles": "/images/services/meso-treatments.webp",
  "stretch-marks": "/images/services/meso-microneedling.webp",
  "microdermabrasion-dermaplaning": "/images/services/chemical-peels.webp",
};

/**
 * Gives the five new treatments their own photos. Only replaces a cover that
 * is still the original placeholder, so an image chosen in the admin stays.
 */
export async function setNewTreatmentImages(db: Firestore, { apply, log = () => {} }: SyncOptions) {
  let changes = 0;
  for (const [id, placeholder] of Object.entries(PLACEHOLDER_COVERS)) {
    const wanted = DEFAULT_SERVICES.find((s) => s.id === id)?.coverImageUrl;
    const ref = db.collection(C.services).doc(id);
    const snap = await ref.get();
    if (!wanted || !snap.exists || snap.data()?.coverImageUrl !== placeholder) continue;
    changes += 1;
    log(`  ${id}: ${placeholder} -> ${wanted}`);
    if (apply) await ref.set({ coverImageUrl: wanted, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return changes;
}

export const CLOSED_SUNDAYS_MIGRATION_ID = "2026-12-closed-sundays";

/** Opening hours change: Monday to Saturday 2-8 PM, closed on Sundays. */
export async function setClosedSundays(db: Firestore, { apply, log = () => {} }: SyncOptions) {
  let changes = 0;
  const hours = DEFAULT_SETTINGS.openingHours;
  const targets = [
    db.collection(C.settings).doc(SETTINGS_DOC_ID),
    db.collection(C.branches).doc(DEFAULT_BRANCH_ID),
  ];
  for (const ref of targets) {
    const snap = await ref.get();
    if (!snap.exists || JSON.stringify(snap.data()?.openingHours) === JSON.stringify(hours)) continue;
    changes += 1;
    log(`  ${ref.path}: openingHours -> Monday to Saturday, closed Sunday`);
    if (apply) await ref.set({ openingHours: hours, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  const faq = DEFAULT_FAQS.find((f) => f.id === "f10");
  const faqRef = db.collection(C.faqs).doc("f10");
  const faqSnap = await faqRef.get();
  if (faq && faqSnap.exists && faqSnap.data()?.answer !== faq.answer) {
    changes += 1;
    log("  FAQ f10: answer updated");
    if (apply) await faqRef.set({ answer: faq.answer, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return changes;
}
