/**
 * Runs once when a server instance starts. Used for one-off content updates
 * that must reach the live database without anyone running a script.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { runPendingMigrations } = await import("@/server/migrations/run");
  // Never let a migration problem stop the site from serving.
  runPendingMigrations().catch((error) => console.error("[migrations] failed", error));
}
