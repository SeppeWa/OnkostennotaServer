import "../config/env.js";
import { ensurePasswordResetColumns } from "../config/ensureSchema.js";
import pool from "../config/db.js";

const run = async () => {
  await ensurePasswordResetColumns();
  console.log("Kolommen resetTokenHash en resetTokenExpires staan klaar.");
};

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
