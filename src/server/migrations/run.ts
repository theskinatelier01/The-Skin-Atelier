import { FieldValue } from "firebase-admin/firestore";

import { adminDb, isAdminConfigured } from "@/lib/firebase/admin";

import { GOOGLE_SYNC_MIGRATION_ID, runGoogleProfileSync } from "./google-profile-sync";

const MIGRATIONS = "migrations";

/**
 * Applies the content migration once per database. The marker document is
 * created with `create()`, which fails if it already exists, so when several
 * server instances start together only one of them runs it. If the run fails
 * the marker is removed and the next server start tries again.
 */
export async function runPendingMigrations() {
  if (!isAdminConfigured) return;

  const db = adminDb();
  const marker = db.collection(MIGRATIONS).doc(GOOGLE_SYNC_MIGRATION_ID);

  try {
    await marker.create({ status: "running", startedAt: FieldValue.serverTimestamp() });
  } catch {
    return; // Already applied, or another instance is applying it now.
  }

  const lines: string[] = [];
  try {
    const changes = await runGoogleProfileSync(db, { apply: true, log: (line) => lines.push(line) });
    await marker.set(
      { status: "done", changes, log: lines.join("\n").slice(0, 50_000), finishedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    console.log(`[migrations] ${GOOGLE_SYNC_MIGRATION_ID}: ${changes} changes applied`);
  } catch (error) {
    await marker.delete().catch(() => undefined);
    throw error;
  }
}
