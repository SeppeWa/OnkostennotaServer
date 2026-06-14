import pool from "../config/db.js";

const normalizeCode = (value) => (value ?? "").toString().trim();

export const getOnkostenCodes = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT code
       FROM onkosten_codes
       WHERE organisatieId = ?
       ORDER BY code ASC`,
      [req.user.organisatieId],
    );

    res.json(rows.map((row) => row.code));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addOnkostenCode = async (req, res) => {
  const code = normalizeCode(req.body?.code);

  if (!code) {
    return res.status(400).json({ message: "Code is verplicht" });
  }

  if (code.length > 50) {
    return res.status(400).json({ message: "Code is te lang" });
  }

  try {
    await pool.query(
      `INSERT INTO onkosten_codes (organisatieId, code)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code)`,
      [req.user.organisatieId, code],
    );

    res.status(201).json({ code });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database insert error" });
  }
};

export const deleteOnkostenCode = async (req, res) => {
  const code = normalizeCode(req.params?.code);

  if (!code) {
    return res.status(400).json({ message: "Code is verplicht" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    await connection.query(
      `UPDATE onkostennotas o
       JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
       SET o.code = NULL
       WHERE g.organisatieId = ? AND o.code = ?`,
      [req.user.organisatieId, code],
    );

    const [result] = await connection.query(
      `DELETE FROM onkosten_codes
       WHERE organisatieId = ? AND code = ?`,
      [req.user.organisatieId, code],
    );

    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Code niet gevonden" });
    }

    await connection.commit();
    res.json({ message: "Code verwijderd" });
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database delete error" });
  } finally {
    connection.release();
  }
};

export const getAllOnkosten = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `
      SELECT o.*, g.naam
      FROM onkostennotas o
      JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
      WHERE g.organisatieId = ?
    `,
      [req.user.organisatieId],
    );

    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Database error" });
  }
};

export const getOnkostenByGebruikerId = async (req, res) => {
  const { gebruikerId } = req.params;
  try {
    const [rows] = await pool.query(
      "SELECT * FROM onkostennotas WHERE gebruikerId = ?",
      [gebruikerId],
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addOnkost = async (req, res) => {
  const { omschrijving, status, prijs } = req.body;
  const gebruikerId = req.user?.gebruikerId;

  const datum = new Date(Date.now()).toISOString().split("T")[0];
  if (
    !datum ||
    !omschrijving ||
    !status ||
    prijs === undefined ||
    prijs === null
  ) {
    return res.status(400).json({ error: "Vul alle verplichte velden in." });
  }

  try {
    const [result] = await pool.query(
      `INSERT INTO onkostennotas (datum, omschrijving, gebruikerId, status, prijs, code, datumBetaald)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [datum, omschrijving, gebruikerId, status, prijs, null, null],
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database insert error" });
  }
};

export const updateOnkostStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  try {
    if (req.user.role !== "kassier") {
      return res
        .status(403)
        .json({ message: "Alleen kassiers mogen dit doen" });
    }

    const [result] = await pool.query(
      "UPDATE onkostennotas SET status = ? WHERE onkostenId = ?",
      [status, id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Onkost niet gevonden" });
    }

    res.json({ message: "Status bijgewerkt" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  }
};

export const betaalOnkost = async (req, res) => {
  const { id } = req.params;
  const code = normalizeCode(req.body?.code);

  if (!code) {
    return res.status(400).json({ message: "Code is verplicht" });
  }

  if (code.length > 50) {
    return res.status(400).json({ message: "Code is te lang" });
  }

  try {
    if (req.user.role !== "kassier") {
      return res
        .status(403)
        .json({ message: "Alleen kassiers mogen dit doen" });
    }

    await pool.query(
      `INSERT INTO onkosten_codes (organisatieId, code)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code)`,
      [req.user.organisatieId, code],
    );

    const [result] = await pool.query(
      `UPDATE onkostennotas
       SET status = 'Betaald', code = ?, datumBetaald = NOW()
       WHERE onkostenId = ? AND status <> 'Betaald'`,
      [code, id],
    );

    if (result.affectedRows === 0) {
      return res
        .status(409)
        .json({ message: "Onkost is al betaald of niet gevonden" });
    }

    res.json({ message: "Onkost betaald" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  }
};

export const updateOnkostCode = async (req, res) => {
  const { id } = req.params;
  const code = normalizeCode(req.body?.code);

  if (!code) {
    return res.status(400).json({ message: "Code is verplicht" });
  }

  if (code.length > 50) {
    return res.status(400).json({ message: "Code is te lang" });
  }

  try {
    if (req.user.role !== "kassier") {
      return res
        .status(403)
        .json({ message: "Alleen kassiers mogen dit doen" });
    }

    await pool.query(
      `INSERT INTO onkosten_codes (organisatieId, code)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code)`,
      [req.user.organisatieId, code],
    );

    const [result] = await pool.query(
      `UPDATE onkostennotas o
       JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
       SET o.code = ?
       WHERE o.onkostenId = ? AND g.organisatieId = ?`,
      [code, id, req.user.organisatieId],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Onkost niet gevonden" });
    }

    res.json({ message: "Code aangepast" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  }
};

export const gebruikerDeleteEigenOnkost = async (req, res) => {
  const { id } = req.params;

  try {
    const [rows] = await pool.query(
      "SELECT onkostenId, status, datumBetaald FROM onkostennotas WHERE onkostenId = ? AND gebruikerId = ?",
      [id, req.user.gebruikerId],
    );
    if (rows.length === 0) {
      return res
        .status(404)
        .json({ message: "Onkost niet gevonden of niet van deze gebruiker" });
    }

    const { status, datumBetaald } = rows[0];
    const statusBetaald =
      typeof status === "string" && status.toLowerCase().includes("betaald");
    const datumBetaaldValid =
      !!datumBetaald &&
      !(
        typeof datumBetaald === "string" &&
        datumBetaald.startsWith("0000-00-00")
      );

    if (statusBetaald || datumBetaaldValid) {
      return res
        .status(409)
        .json({
          message: "Onkost is al betaald en kan niet worden verwijderd",
        });
    }

    const [result] = await pool.query(
      "DELETE FROM onkostennotas WHERE onkostenId = ? AND gebruikerId = ?",
      [id, req.user.gebruikerId],
    );

    if (result.affectedRows === 0) {
      return res
        .status(409)
        .json({ message: "Onkost kon niet worden verwijderd" });
    }

    res.json({ message: "Onkostennota succesvol verwijderd" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};
