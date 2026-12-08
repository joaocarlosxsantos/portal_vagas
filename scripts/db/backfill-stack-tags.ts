import { Client } from "pg";
import { assertSafeMigrationTarget } from "../../src/db/guard.ts";
import {
  backfillHistoricalJobStackTags,
  DEFAULT_BACKFILL_BATCH_SIZE,
} from "../../src/db/repositories/jobs-backfill.ts";

function parseArgs(argv: readonly string[]) {
  let dryRun = false;
  let batchSize = DEFAULT_BACKFILL_BATCH_SIZE;
  let maxBatches: number | undefined;
  let afterId: string | null = null;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--batch-size=")) {
      batchSize = Number.parseInt(arg.slice("--batch-size=".length), 10);
    } else if (arg.startsWith("--max-batches=")) {
      maxBatches = Number.parseInt(arg.slice("--max-batches=".length), 10);
    } else if (arg.startsWith("--after-id=")) {
      afterId = arg.slice("--after-id=".length) || null;
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }

  return { dryRun, batchSize, maxBatches, afterId };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const { target, url, identity } = assertSafeMigrationTarget(process.env);
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    await client.query("SET ROLE radardev_owner");
    const result = await backfillHistoricalJobStackTags(client, args);
    console.log(
      JSON.stringify({
        ok: true,
        action: "db:backfill-stack-tags",
        target,
        host: identity.host,
        database: identity.database,
        ...result,
      })
    );
  } finally {
    await client.query("RESET ROLE").catch(() => undefined);
    await client.end();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error
      ? error.message
      : "Erro desconhecido em db:backfill-stack-tags.";
  console.error(
    JSON.stringify({ ok: false, action: "db:backfill-stack-tags", error: message })
  );
  process.exitCode = 1;
});
