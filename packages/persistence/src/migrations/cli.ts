import { connectDatabase, disconnectDatabase } from "../connection.js";
import { runMigrations } from "./runner.js";

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (uri === undefined || uri.trim().length === 0) {
    console.error("MONGODB_URI is required to run migrations");
    process.exitCode = 1;
    return;
  }

  const operatorRef = process.env.MIGRATION_OPERATOR_REF ?? "cli";
  await connectDatabase(uri);
  try {
    const result = await runMigrations({ operatorRef });
    console.log(JSON.stringify({ event: "migrations_complete", ...result }));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "Error";
  console.error(JSON.stringify({ event: "migrations_failed", errorName }));
  process.exitCode = 1;
});
