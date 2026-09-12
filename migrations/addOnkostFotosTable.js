import "../config/env.js";
import pool from "../config/db.js";

const run = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS onkosten_fotos (
      fotoId INT NOT NULL AUTO_INCREMENT,
      onkostenId INT NOT NULL,
      fotoKey VARCHAR(255) NOT NULL,
      PRIMARY KEY (fotoId),
      INDEX idx_onkosten_fotos_onkost (onkostenId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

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
