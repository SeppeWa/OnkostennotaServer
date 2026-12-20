import "../config/env.js";
import pool from "../config/db.js";
import { ensureDatabase } from "../config/schema.js";

const run = async () => {
  await ensureDatabase();
  console.log("Todo schema is klaar.");
};

run()
  .catch((err) => {
    console.error("Todo schema migratie mislukt:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
