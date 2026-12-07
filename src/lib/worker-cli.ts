import { ensureMigrated } from "@/db";
import { backgroundWorker } from "@/lib/worker";

async function main() {
  await ensureMigrated();
  await backgroundWorker.start("separate");
  console.log(`[oddbrick-tickets-worker] Started separate worker (${backgroundWorker.workerId})`);

  const shutdown = async (signal: string) => {
    console.log(`[oddbrick-tickets-worker] Received ${signal}, shutting down gracefully...`);
    await backgroundWorker.stop();
    process.exit(0);
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[oddbrick-tickets-worker] Fatal error:", err);
  process.exit(1);
});
