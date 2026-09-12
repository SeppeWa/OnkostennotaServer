import "../config/env.js";
import pool from "../config/db.js";

const run = async () => {
  const [columns] = await pool.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'onkostennotas'
       AND COLUMN_NAME = 'fotoKey'`,
  );

  if (columns.length === 0) {
    await pool.query(
      "ALTER TABLE onkostennotas ADD COLUMN fotoKey VARCHAR(255) NULL",
    );
    console.log("Kolom fotoKey toegevoegd.");
  } else {
    console.log("Kolom fotoKey bestaat al.");
  }
};

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
