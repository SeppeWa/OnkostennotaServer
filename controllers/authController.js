import crypto from "node:crypto";
import pool from "../config/db.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { getRequiredEnv } from "../config/env.js";
import { getFrontendUrl, sendPasswordResetMail } from "../config/mail.js";

const RESET_REQUEST_COOLDOWN_MS = 60_000;
const resetRequests = new Map();

const hashResetToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const isResetRateLimited = (email) => {
  const now = Date.now();
  const lastRequest = resetRequests.get(email) || 0;

  if (now - lastRequest < RESET_REQUEST_COOLDOWN_MS) {
    return true;
  }

  resetRequests.set(email, now);
  return false;
};

const getJwtSecret = () => getRequiredEnv("JWT_SECRET");

export const login = async (req, res) => {
  const { email, wachtwoord } = req.body;

  try {
    const [rows] = await pool.query(
      "SELECT * FROM gebruikers WHERE email = ? AND isDeleted = 0",
      [email],
    );

    if (rows.length === 0) {
      return res
        .status(400)
        .json({ message: "Ongeldig e-mailadres of wachtwoord" });
    }

    const gebruiker = rows[0];

    const isMatch = await bcrypt.compare(wachtwoord, gebruiker.wachtwoord);
    if (!isMatch) {
      return res
        .status(400)
        .json({ message: "Ongeldig e-mailadres of wachtwoord" });
    }

    const token = jwt.sign(
      {
        gebruikerId: gebruiker.gebruikerId,
        email,
        role: gebruiker.role,
        organisatieId: gebruiker.organisatieId,
      },
      getJwtSecret(),
      { expiresIn: "1d" },
    );

    res.json({
      token,
      gebruiker: {
        gebruikerId: gebruiker.gebruikerId,
        naam: gebruiker.naam,
        email: gebruiker.email,
        roles: [gebruiker.role],
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const adminCreateUser = async (req, res) => {
  const naam = (req.body?.naam ?? "").toString().trim();
  const email = (req.body?.email ?? "").toString().trim();
  const wachtwoord = req.body?.wachtwoord;
  const role = req.body?.role || "gebruiker";
  const allowedRoles = ["gebruiker", "kassier", "hoofdleiding"];

  if (!naam || !email || !wachtwoord) {
    return res
      .status(400)
      .json({ message: "Naam, e-mail en wachtwoord zijn verplicht" });
  }

  if (!allowedRoles.includes(role)) {
    return res.status(400).json({ message: "Ongeldige rol" });
  }

  try {
    const [existing] = await pool.query(
      "SELECT gebruikerId FROM gebruikers WHERE email = ?",
      [email],
    );
    if (existing.length > 0) {
      return res.status(400).json({ message: "Email bestaat al" });
    }

    const hashedPassword = await bcrypt.hash(wachtwoord, 10);

    const [result] = await pool.query(
      `INSERT INTO gebruikers 
       (naam, email, wachtwoord, role, organisatieId, isDeleted)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [naam, email, hashedPassword, role, req.user.organisatieId, 0],
    );

    res.json({
      message: "Gebruiker succesvol aangemaakt",
      gebruikerId: result.insertId,
      naam,
      email,
      role,
      bestuurstaken: [],
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const adminDeleteUser = async (req, res) => {
  const { id } = req.params;

  try {
    if (Number(id) === Number(req.user.gebruikerId)) {
      return res.status(400).json({ message: "Je kan jezelf niet verwijderen" });
    }

    const [existing] = await pool.query(
      "SELECT gebruikerId, role FROM gebruikers WHERE gebruikerId = ? AND organisatieId = ? AND isDeleted = 0",
      [id, req.user.organisatieId],
    );
    if (existing.length === 0) {
      return res.status(404).json({ message: "Gebruiker niet gevonden" });
    }

    if (existing[0].role === "admin") {
      return res.status(403).json({ message: "Admin kan niet verwijderd worden" });
    }

    await pool.query(
      "UPDATE gebruikers SET isDeleted = 1 WHERE gebruikerId = ? AND organisatieId = ?",
      [id, req.user.organisatieId],
    );

    res.json({ message: "Gebruiker succesvol verwijderd" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};
export const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader)
    return res.status(401).json({ message: "Geen token meegegeven" });

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Ongeldige token" });
  }
};

export const getAllGebruikers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId, naam, email, role
       FROM gebruikers
       WHERE organisatieId = ? AND isDeleted = 0
       ORDER BY naam ASC`,
      [req.user.organisatieId],
    );

    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon gebruikers niet ophalen" });
  }
};

export const forgotPassword = async (req, res) => {
  const email = (req.body?.email ?? "").toString().trim();
  const genericMessage = {
    message:
      "Als dit e-mailadres bij ons bekend is, ontvang je een mail met een resetlink.",
  };

  if (!email) {
    return res.status(400).json({ message: "E-mailadres is verplicht" });
  }

  try {
    if (isResetRateLimited(email.toLowerCase())) {
      return res.json(genericMessage);
    }

    const [rows] = await pool.query(
      "SELECT gebruikerId, naam, email FROM gebruikers WHERE email = ? AND isDeleted = 0",
      [email],
    );

    if (rows.length === 0) {
      return res.json(genericMessage);
    }

    const gebruiker = rows[0];
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashResetToken(token);

    await pool.query(
      `UPDATE gebruikers
       SET resetTokenHash = ?, resetTokenExpires = DATE_ADD(NOW(), INTERVAL 1 HOUR)
       WHERE gebruikerId = ?`,
      [tokenHash, gebruiker.gebruikerId],
    );

    const resetUrl = `${getFrontendUrl()}/wachtwoord-reset?token=${token}`;

    try {
      await sendPasswordResetMail({
        to: gebruiker.email,
        naam: gebruiker.naam,
        resetUrl,
      });
    } catch (mailError) {
      console.error("Wachtwoord-resetmail versturen mislukt:", mailError);
    }

    return res.json(genericMessage);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const verifyResetToken = async (req, res) => {
  const token = (req.query?.token ?? "").toString().trim();

  if (!token) {
    return res.json({ valid: false });
  }

  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId
       FROM gebruikers
       WHERE resetTokenHash = ?
         AND resetTokenExpires > NOW()
         AND isDeleted = 0`,
      [hashResetToken(token)],
    );

    return res.json({ valid: rows.length > 0 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const resetPassword = async (req, res) => {
  const token = (req.body?.token ?? "").toString().trim();
  const wachtwoord = req.body?.wachtwoord;

  if (!token || !wachtwoord) {
    return res
      .status(400)
      .json({ message: "Token en wachtwoord zijn verplicht" });
  }

  if (String(wachtwoord).length < 8) {
    return res
      .status(400)
      .json({ message: "Wachtwoord moet minstens 8 tekens lang zijn" });
  }

  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId
       FROM gebruikers
       WHERE resetTokenHash = ?
         AND resetTokenExpires > NOW()
         AND isDeleted = 0`,
      [hashResetToken(token)],
    );

    if (rows.length === 0) {
      return res
        .status(400)
        .json({ message: "Deze resetlink is ongeldig of verlopen" });
    }

    const hashedPassword = await bcrypt.hash(wachtwoord, 10);

    await pool.query(
      `UPDATE gebruikers
       SET wachtwoord = ?, resetTokenHash = NULL, resetTokenExpires = NULL
       WHERE gebruikerId = ?`,
      [hashedPassword, rows[0].gebruikerId],
    );

    return res.json({
      message: "Wachtwoord is bijgewerkt. Je kan nu inloggen.",
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const updateGebruikerRole = async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;

  const allowedRoles = ["gebruiker", "kassier", "hoofdleiding", "admin"];
  if (!allowedRoles.includes(role)) {
    return res.status(400).json({ message: "Ongeldige rol" });
  }

  try {
    const [result] = await pool.query(
      "UPDATE gebruikers SET role = ? WHERE gebruikerId = ? AND organisatieId = ?",
      [role, id, req.user.organisatieId],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Gebruiker niet gevonden" });
    }

    res.json({ message: "Rol bijgewerkt" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon rol niet bijwerken" });
  }
};
