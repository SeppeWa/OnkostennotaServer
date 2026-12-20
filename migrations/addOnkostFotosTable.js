import "../config/env.js";
import pool from "../config/db.js";
import { ensureDatabase } from "../config/schema.js";

const run = async () => {
  await ensureDatabase();

  const [legacy] = await pool.query(
    `SELECT onkostenId, fotoKey
     FROM onkostennotas
     WHERE fotoKey IS NOT NULL AND fotoKey <> ''`,
  );

  for (const row of legacy) {
    const [existing] = await pool.query(
      `SELECT fotoId
       FROM onkosten_fotos
       WHERE onkostenId = ? AND fotoKey = ?
       LIMIT 1`,
      [row.onkostenId, row.fotoKey],
    );
    if (existing.length > 0) continue;

    await pool.query(
      `INSERT INTO onkosten_fotos (onkostenId, fotoKey)
       VALUES (?, ?)`,
      [row.onkostenId, row.fotoKey],
    );
  }

  console.log(`Tabel onkosten_fotos klaar. ${legacy.length} bestaande foto(s) overgezet.`);
};

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
