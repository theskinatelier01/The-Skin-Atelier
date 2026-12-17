/**
 * Runs once when a server instance starts. Used for one-off content updates
 * that must reach the live database without anyone running a script.
 */
export async function register() {
  // The import must sit inside this check so the edge bundle never includes
  // firebase-admin (Next.js removes the block for the edge runtime).
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { runPendingMigrations } = await import("./server/migrations/run");
    // Never let a migration problem stop the site from serving.
    runPendingMigrations().catch((error: unknown) => console.error("[migrations] failed", error));
  }
}
