import pool from "../config/db.js";
import { supabaseAdmin, TICKET_BUCKET } from "../config/supabase.js";
import { MAX_TICKET_PHOTOS } from "../middleware/uploadTicket.js";

const SIGNED_FOTO_TTL_SECONDS = 60;

const sanitizeFileName = (name) => {
  const cleaned = (name || "ticket")
    .toString()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
  return cleaned || "ticket";
};

const buildFotoKey = (organisatieId, onkostenId, originalName, index = 0) =>
  `${organisatieId}/${onkostenId}/${Date.now()}-${index}-${sanitizeFileName(originalName)}`;

const serializeOnkost = (row) => {
  const { fotoKey, fotoAantal = 0, ...rest } = row;
  return {
    ...rest,
    fotoAantal,
    heeftFoto: fotoAantal > 0,
  };
};

const attachFotoCounts = async (rows) => {
  if (!rows.length) return rows;

  const [counts] = await pool.query(
    `SELECT onkostenId, COUNT(*) AS aantal
     FROM onkosten_fotos
     WHERE onkostenId IN (?)
     GROUP BY onkostenId`,
    [rows.map((row) => row.onkostenId)],
  );

  const countById = new Map(
    counts.map((row) => [Number(row.onkostenId), Number(row.aantal)]),
  );

  for (const row of rows) {
    const fromTable = countById.get(Number(row.onkostenId)) || 0;
    const fromLegacy = row.fotoKey && fromTable === 0 ? 1 : 0;
    row.fotoAantal = fromTable + fromLegacy;
  }

  return rows;
};

const serializeOnkosten = async (rows) => {
  await attachFotoCounts(rows);
  return attachYearCodes(rows).map(serializeOnkost);
};

const removeTicketFiles = async (fotoKeys) => {
  const keys = [...new Set((fotoKeys || []).filter(Boolean))];
  if (keys.length === 0) return;

  const { error } = await supabaseAdmin.storage.from(TICKET_BUCKET).remove(keys);
  if (error) {
    console.error("Tickets verwijderen uit Storage mislukt:", error);
  }
};

const getFotoKeysForOnkost = async (executor, onkostenId, legacyKey) => {
  const [rows] = await executor.query(
    "SELECT fotoKey FROM onkosten_fotos WHERE onkostenId = ?",
    [onkostenId],
  );
  const keys = rows.map((row) => row.fotoKey);
  if (legacyKey && !keys.includes(legacyKey)) keys.push(legacyKey);
  return keys;
};

const YEAR_CODE_PATTERN = /^(\d+)-(\d{2})$/;

const normalizeCode = (value) => (value ?? "").toString().trim();

const getLocalDateParts = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
      };
    }
  }

  const date = value instanceof Date ? value : new Date(value);
  if (isNaN(date)) return null;

  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  };
};

const getYearFromDatum = (value) => getLocalDateParts(value)?.year ?? null;

const formatYearCode = (sequence, year) => {
  const nn = String(sequence).padStart(2, "0");
  const yy = String(year).slice(-2);
  return `${nn}-${yy}`;
};

const getSortableDate = (value) => {
  const parts = getLocalDateParts(value);
  if (!parts) return "";
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
};

const compareOldestFirst = (a, b) => {
  const dateA = getSortableDate(a.datum);
  const dateB = getSortableDate(b.datum);
  if (dateA !== dateB) return dateA.localeCompare(dateB);
  return Number(a.onkostenId) - Number(b.onkostenId);
};

const attachYearCodes = (rows) => {
  const byYear = new Map();

  for (const row of rows) {
    const year = getYearFromDatum(row.datum);
    if (!year) continue;
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(row);
  }

  for (const [year, items] of byYear) {
    items.sort(compareOldestFirst);
    items.forEach((item, index) => {
      item.yearCode = formatYearCode(index + 1, year);
    });
  }

  for (const row of rows) {
    const sortable = getSortableDate(row.datum);
    if (sortable) row.datum = sortable;
  }

  return rows;
};

const getEffectiveCode = (item) =>
  normalizeCode(item?.code) || normalizeCode(item?.yearCode);

const getNextYearCode = async (executor, organisatieId, year) => {
  const yy = String(year).slice(-2);
  const [rows] = await executor.query(
    `SELECT o.code
     FROM onkostennotas o
     JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
     WHERE g.organisatieId = ? AND YEAR(o.datum) = ?`,
    [organisatieId, year],
  );

  let maxSequence = rows.length;
  for (const row of rows) {
    const match = normalizeCode(row.code).match(YEAR_CODE_PATTERN);
    if (match && match[2] === yy) {
      maxSequence = Math.max(maxSequence, Number(match[1]));
    }
  }

  return formatYearCode(maxSequence + 1, year);
};

const ensureCodeInList = async (executor, organisatieId, code) => {
  await executor.query(
    `INSERT INTO onkosten_codes (organisatieId, code)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE code = VALUES(code)`,
    [organisatieId, code],
  );
};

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
      ORDER BY o.datum DESC, o.onkostenId DESC
    `,
      [req.user.organisatieId],
    );

    res.json(await serializeOnkosten(rows));
  } catch (err) {
    res.status(500).json({ error: "Database error" });
  }
};

export const getOnkostenByGebruikerId = async (req, res) => {
  const { gebruikerId } = req.params;
  try {
    const [rows] = await pool.query(
      `SELECT *
       FROM onkostennotas
       WHERE gebruikerId = ?
       ORDER BY datum DESC, onkostenId DESC`,
      [gebruikerId],
    );
    res.json(await serializeOnkosten(rows));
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

  const files = req.ticketFiles || [];
  if (files.length > MAX_TICKET_PHOTOS) {
    return res
      .status(400)
      .json({ message: `Maximum ${MAX_TICKET_PHOTOS} foto's per onkost.` });
  }

  let insertId = null;
  const uploadedKeys = [];

  try {
    const year = getYearFromDatum(datum);
    const code = year
      ? await getNextYearCode(pool, req.user.organisatieId, year)
      : null;

    if (code) {
      await ensureCodeInList(pool, req.user.organisatieId, code);
    }

    const [result] = await pool.query(
      `INSERT INTO onkostennotas (datum, omschrijving, gebruikerId, status, prijs, code, datumBetaald)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [datum, omschrijving, gebruikerId, status, prijs, code, null],
    );
    insertId = result.insertId;

    for (const [index, file] of files.entries()) {
      const fotoKey = buildFotoKey(
        req.user.organisatieId,
        insertId,
        file.originalname,
        index,
      );

      const { error: uploadError } = await supabaseAdmin.storage
        .from(TICKET_BUCKET)
        .upload(fotoKey, file.buffer, {
          contentType: file.mimetype,
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      uploadedKeys.push(fotoKey);
      await pool.query(
        "INSERT INTO onkosten_fotos (onkostenId, fotoKey) VALUES (?, ?)",
        [insertId, fotoKey],
      );
    }

    res.status(201).json({
      id: insertId,
      code,
      fotoAantal: uploadedKeys.length,
      heeftFoto: uploadedKeys.length > 0,
    });
  } catch (err) {
    if (insertId) {
      try {
        await pool.query("DELETE FROM onkosten_fotos WHERE onkostenId = ?", [
          insertId,
        ]);
        await pool.query("DELETE FROM onkostennotas WHERE onkostenId = ?", [
          insertId,
        ]);
      } catch (cleanupErr) {
        console.error(cleanupErr);
      }
    }
    await removeTicketFiles(uploadedKeys);
    console.error(err);
    res.status(500).json({
      message: files.length
        ? "Foto's uploaden mislukt. Probeer opnieuw."
        : "Database insert error",
      error: files.length ? undefined : "Database insert error",
    });
  }
};

export const getOnkostFotos = async (req, res) => {
  const { id } = req.params;

  try {
    const [onkosten] = await pool.query(
      `SELECT o.onkostenId, o.fotoKey
       FROM onkostennotas o
       JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
       WHERE o.onkostenId = ? AND g.organisatieId = ?`,
      [id, req.user.organisatieId],
    );

    if (onkosten.length === 0) {
      return res.status(404).json({ message: "Onkost niet gevonden" });
    }

    const keys = await getFotoKeysForOnkost(pool, id, onkosten[0].fotoKey);
    if (keys.length === 0) {
      return res.status(404).json({ message: "Geen ticket aanwezig" });
    }

    const { data, error } = await supabaseAdmin.storage
      .from(TICKET_BUCKET)
      .createSignedUrls(keys, SIGNED_FOTO_TTL_SECONDS);

    if (error) {
      console.error(error);
      return res.status(500).json({ message: "Tickets konden niet worden geopend" });
    }

    const fotos = (data || [])
      .map((item) => item?.signedUrl)
      .filter(Boolean)
      .map((url) => ({ url }));

    if (fotos.length === 0) {
      return res.status(500).json({ message: "Tickets konden niet worden geopend" });
    }

    res.json({ fotos, url: fotos[0].url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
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
  let code = normalizeCode(req.body?.code);

  try {
    if (req.user.role !== "kassier") {
      return res
        .status(403)
        .json({ message: "Alleen kassiers mogen dit doen" });
    }

    if (!code) {
      const [currentRows] = await pool.query(
        `SELECT o.*
         FROM onkostennotas o
         JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
         WHERE o.onkostenId = ? AND g.organisatieId = ?`,
        [id, req.user.organisatieId],
      );
      const current = currentRows[0];
      const year = getYearFromDatum(current?.datum);

      if (current && year) {
        const [yearRows] = await pool.query(
          `SELECT o.*
           FROM onkostennotas o
           JOIN gebruikers g ON o.gebruikerId = g.gebruikerId
           WHERE g.organisatieId = ? AND YEAR(o.datum) = ?`,
          [req.user.organisatieId, year],
        );
        const withCodes = attachYearCodes(yearRows).find(
          (row) => Number(row.onkostenId) === Number(id),
        );
        code = getEffectiveCode(withCodes);
      }
    }

    if (!code) {
      return res.status(400).json({ message: "Code is verplicht" });
    }

    if (code.length > 50) {
      return res.status(400).json({ message: "Code is te lang" });
    }

    await ensureCodeInList(pool, req.user.organisatieId, code);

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

    res.json({ message: "Onkost betaald", code });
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
      "SELECT onkostenId, status, datumBetaald, fotoKey FROM onkostennotas WHERE onkostenId = ? AND gebruikerId = ?",
      [id, req.user.gebruikerId],
    );
    if (rows.length === 0) {
      return res
        .status(404)
        .json({ message: "Onkost niet gevonden of niet van deze gebruiker" });
    }

    const { status, datumBetaald, fotoKey } = rows[0];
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

    const fotoKeys = await getFotoKeysForOnkost(pool, id, fotoKey);
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      await connection.query(
        "DELETE FROM onkosten_fotos WHERE onkostenId = ?",
        [id],
      );
      const [result] = await connection.query(
        "DELETE FROM onkostennotas WHERE onkostenId = ? AND gebruikerId = ?",
        [id, req.user.gebruikerId],
      );

      if (result.affectedRows === 0) {
        await connection.rollback();
        return res
          .status(409)
          .json({ message: "Onkost kon niet worden verwijderd" });
      }

      await connection.commit();
    } catch (deleteErr) {
      try {
        await connection.rollback();
      } catch (rollbackErr) {
        console.error(rollbackErr);
      }
      throw deleteErr;
    } finally {
      connection.release();
    }

    await removeTicketFiles(fotoKeys);

    res.json({ message: "Onkostennota succesvol verwijderd" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};
