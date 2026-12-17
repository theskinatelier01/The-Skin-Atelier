import { FieldValue, type Firestore } from "firebase-admin/firestore";

import { adminDb, isAdminConfigured } from "@/lib/firebase/admin";

import {
  GOOGLE_SYNC_MIGRATION_ID,
  HIDE_PLACEHOLDERS_MIGRATION_ID,
  hidePlaceholderTestimonials,
  runGoogleProfileSync,
  setClosedSundays,
  setNewTreatmentImages,
  CLOSED_SUNDAYS_MIGRATION_ID,
  TREATMENT_IMAGES_MIGRATION_ID,
} from "./google-profile-sync";

const MIGRATIONS = "migrations";

type Migration = {
  id: string;
  run: (db: Firestore, options: { apply: boolean; log: (line: string) => void }) => Promise<number>;
};

/** Applied in order, each once per database. Append new ones; never reorder. */
const PENDING: Migration[] = [
  { id: GOOGLE_SYNC_MIGRATION_ID, run: runGoogleProfileSync },
  { id: HIDE_PLACEHOLDERS_MIGRATION_ID, run: hidePlaceholderTestimonials },
  { id: TREATMENT_IMAGES_MIGRATION_ID, run: setNewTreatmentImages },
  { id: CLOSED_SUNDAYS_MIGRATION_ID, run: setClosedSundays },
];

/**
 * Applies each migration once per database. The marker document is created
 * with `create()`, which fails if it already exists, so when several server
 * instances start together only one of them runs it. If a run fails its
 * marker is removed and the next server start tries again.
 */
export async function runPendingMigrations() {
  if (!isAdminConfigured) return;
  const db = adminDb();
  for (const migration of PENDING) {
    await runOnce(db, migration);
  }
}

async function runOnce(db: Firestore, migration: Migration) {
  const marker = db.collection(MIGRATIONS).doc(migration.id);
  try {
    await marker.create({ status: "running", startedAt: FieldValue.serverTimestamp() });
  } catch {
    return; // Already applied, or another instance is applying it now.
  }

  const lines: string[] = [];
  try {
    const changes = await migration.run(db, { apply: true, log: (line) => lines.push(line) });
    await marker.set(
      { status: "done", changes, log: lines.join("\n").slice(0, 50_000), finishedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    console.log(`[migrations] ${migration.id}: ${changes} changes applied`);
  } catch (error) {
    await marker.delete().catch(() => undefined);
    throw error;
  }
}
