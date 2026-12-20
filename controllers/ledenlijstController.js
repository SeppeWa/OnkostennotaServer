import pool from "../config/db.js";
import { userHasRole } from "../config/roles.js";
import { parseLedenlijstWorkbook } from "../lib/parseLedenlijst.js";

const canManageLedenlijst = (user) =>
  userHasRole(user, "hoofdleiding", "admin");

const uniqueSorted = (values) =>
  [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right, "nl"),
  );

const serializeLid = (row) => ({
  id: row.id,
  status: row.status || "lid",
  familienaam: row.familienaam,
  voornaam: row.voornaam,
  straat: row.straat || "",
  nummer: row.nummer || "",
  postcode: row.postcode || "",
  gemeente: row.gemeente || "",
  telefoon: row.telefoon || "",
  gsmLid: row.gsmLid || "",
  gsm: row.gsm || "",
  gsm2: row.gsm2 || "",
  email: row.email || "",
  email2: row.email2 || "",
  geslacht: row.geslacht || "",
  geboortejaar: row.geboortejaar,
  geboortemaand: row.geboortemaand,
  geboortedag: row.geboortedag,
  geboortedatum: row.geboortedatum,
  leeftijd: row.leeftijd,
  groep: row.groep || "",
  wijk: row.wijk || "",
  gdprKlj: row.gdprKlj || "",
  gdprNationaal: row.gdprNationaal || "",
  opmerkingen: row.opmerkingen || "",
});

const buildPayload = (meta, rows, canEdit) => {
  const leden = rows.map(serializeLid);
  return {
    canEdit,
    meta: meta
      ? {
          werkjaar: meta.werkjaar,
          bestandsnaam: meta.bestandsnaam,
          aantal: meta.aantal,
          geimporteerdOp: meta.geimporteerdOp,
        }
      : null,
    filters: {
      wijken: uniqueSorted(leden.map((lid) => lid.wijk)),
      groepen: ["-9", "-12", "-16", "+16"].filter((groep) =>
        leden.some((lid) => lid.groep === groep),
      ),
      statussen: uniqueSorted(leden.map((lid) => lid.status)),
      gemeenten: uniqueSorted(leden.map((lid) => lid.gemeente)),
    },
    leden,
  };
};

export const getLedenlijst = async (req, res) => {
  try {
    const organisatieId = req.user.organisatieId;
    const [[meta]] = await pool.query(
      `SELECT werkjaar, bestandsnaam, aantal, geimporteerdOp
       FROM ledenlijsten
       WHERE organisatieId = ?
       LIMIT 1`,
      [organisatieId],
    );
    const [rows] = await pool.query(
      `SELECT *
       FROM leden
       WHERE organisatieId = ?
       ORDER BY familienaam ASC, voornaam ASC`,
      [organisatieId],
    );

    res.json(buildPayload(meta || null, rows, canManageLedenlijst(req.user)));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon de ledenlijst niet laden." });
  }
};

export const uploadLedenlijstExcel = async (req, res) => {
  if (!canManageLedenlijst(req.user)) {
    return res.status(403).json({ message: "Alleen hoofdleiding kan de ledenlijst vervangen." });
  }

  if (!req.file?.buffer) {
    return res.status(400).json({ message: "Upload een Excel-bestand." });
  }

  let parsed;
  try {
    parsed = parseLedenlijstWorkbook(req.file.buffer, {
      filename: req.file.originalname,
      werkjaar: req.body?.werkjaar,
    });
  } catch (err) {
    return res.status(400).json({
      message: err.message || "De Excel kon niet gelezen worden.",
    });
  }

  const organisatieId = req.user.organisatieId;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    await connection.query("DELETE FROM leden WHERE organisatieId = ?", [
      organisatieId,
    ]);

    if (parsed.leden.length) {
      const values = parsed.leden.map((lid) => [
        organisatieId,
        lid.status,
        lid.familienaam,
        lid.voornaam,
        lid.straat,
        lid.nummer,
        lid.postcode,
        lid.gemeente,
        lid.telefoon,
        lid.gsmLid,
        lid.gsm,
        lid.gsm2,
        lid.email,
        lid.email2,
        lid.geslacht,
        lid.geboortejaar,
        lid.geboortemaand,
        lid.geboortedag,
        lid.geboortedatum,
        lid.leeftijd,
        lid.groep,
        lid.wijk,
        lid.gdprKlj,
        lid.gdprNationaal,
        lid.opmerkingen,
      ]);

      await connection.query(
        `INSERT INTO leden (
          organisatieId, status, familienaam, voornaam, straat, nummer,
          postcode, gemeente, telefoon, gsmLid, gsm, gsm2, email, email2, geslacht,
          geboortejaar, geboortemaand, geboortedag, geboortedatum, leeftijd,
          groep, wijk, gdprKlj, gdprNationaal, opmerkingen
        ) VALUES ?`,
        [values],
      );
    }

    await connection.query(
      `INSERT INTO ledenlijsten (
        organisatieId, werkjaar, bestandsnaam, aantal, geimporteerdDoor, geimporteerdOp
      ) VALUES (?, ?, ?, ?, ?, NOW())
      ON CONFLICT (organisatieId) DO UPDATE SET
        werkjaar = EXCLUDED.werkjaar,
        bestandsnaam = EXCLUDED.bestandsnaam,
        aantal = EXCLUDED.aantal,
        geimporteerdDoor = EXCLUDED.geimporteerdDoor,
        geimporteerdOp = EXCLUDED.geimporteerdOp`,
      [
        organisatieId,
        parsed.werkjaar,
        String(req.file.originalname || "ledenlijst.xlsm").slice(0, 255),
        parsed.leden.length,
        req.user.gebruikerId,
      ],
    );

    await connection.commit();

    const [[meta]] = await pool.query(
      `SELECT werkjaar, bestandsnaam, aantal, geimporteerdOp
       FROM ledenlijsten
       WHERE organisatieId = ?
       LIMIT 1`,
      [organisatieId],
    );
    const [rows] = await pool.query(
      `SELECT *
       FROM leden
       WHERE organisatieId = ?
       ORDER BY familienaam ASC, voornaam ASC`,
      [organisatieId],
    );

    res.json(buildPayload(meta, rows, true));
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({
      message: err.sqlMessage
        ? `Opslaan is mislukt: ${err.sqlMessage}`
        : "Opslaan van de ledenlijst is mislukt.",
    });
  } finally {
    connection.release();
  }
};
