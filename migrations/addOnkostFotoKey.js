import "../config/env.js";
import pool from "../config/db.js";
import { ensureDatabase } from "../config/schema.js";

const run = async () => {
  await ensureDatabase();
  console.log("Kolom fotoKey staat in het schema.");
};

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
