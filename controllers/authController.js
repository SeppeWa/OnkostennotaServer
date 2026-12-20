import crypto from "node:crypto";
import pool from "../config/db.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { getRequiredEnv } from "../config/env.js";
import { getFrontendUrl, sendPasswordResetMail } from "../config/mail.js";
import {
  ASSIGNABLE_ROLES,
  attachRolesToUsers,
  getRolesForGebruiker,
  getUserRoles,
  isAdminUser,
  normalizeRoles,
  primaryLegacyRole,
  replaceRoles,
  userHasRole,
} from "../config/roles.js";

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
  const email = (req.body?.email ?? "").toString().trim();
  const wachtwoord = req.body?.wachtwoord;

  if (!email || !wachtwoord) {
    return res
      .status(400)
      .json({ message: "E-mailadres en wachtwoord zijn verplicht" });
  }

  try {
    const [rows] = await pool.query(
      "SELECT * FROM gebruikers WHERE lower(email) = lower(?) AND isDeleted = 0",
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

    const roles = await getRolesForGebruiker(gebruiker.gebruikerId);
    const resolvedRoles = roles.length ? roles : getUserRoles(gebruiker);
    const role = primaryLegacyRole(resolvedRoles) || gebruiker.role;

    const token = jwt.sign(
      {
        gebruikerId: gebruiker.gebruikerId,
        email: gebruiker.email,
        role,
        roles: resolvedRoles,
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
        roles: resolvedRoles,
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
  const roles = normalizeRoles(
    req.body?.roles || req.body?.role || ["leiding", "bestuur"],
  );
  const allowedRoles = new Set(ASSIGNABLE_ROLES);

  if (!naam || !email || !wachtwoord) {
    return res
      .status(400)
      .json({ message: "Naam, e-mail en wachtwoord zijn verplicht" });
  }

  if (roles.length === 0 || roles.some((role) => !allowedRoles.has(role))) {
    return res.status(400).json({ message: "Ongeldige rol" });
  }

  try {
    const [existing] = await pool.query(
      "SELECT gebruikerId FROM gebruikers WHERE lower(email) = lower(?)",
      [email],
    );
    if (existing.length > 0) {
      return res.status(400).json({ message: "Email bestaat al" });
    }

    const hashedPassword = await bcrypt.hash(wachtwoord, 10);
    const role = primaryLegacyRole(roles);

    const [result] = await pool.query(
      `INSERT INTO gebruikers 
       (naam, email, wachtwoord, role, organisatieId, isDeleted)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [naam, email, hashedPassword, role, req.user.organisatieId, 0],
    );

    const savedRoles = await replaceRoles(pool, result.insertId, roles);

    res.json({
      message: "Gebruiker succesvol aangemaakt",
      gebruikerId: result.insertId,
      naam,
      email,
      role,
      roles: savedRoles,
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

    const existingRoles = await getRolesForGebruiker(existing[0].gebruikerId);
    if (isAdminUser({ ...existing[0], roles: existingRoles })) {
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
export const authenticate = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader)
    return res.status(401).json({ message: "Geen token meegegeven" });

  const token = authHeader.split(" ")[1];
  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) {
      // Ook TokenExpiredError (subklasse): verlopen of met ander JWT_SECRET ondertekend.
      return res.status(401).json({ message: "Ongeldige token" });
    }
    console.error("Token verifiëren mislukt:", err);
    return res.status(500).json({ message: "Server error" });
  }

  try {
    const email = String(decoded.email || "").trim().toLowerCase();
    const [accounts] = await pool.query(
      `SELECT gebruikerId, email, role, organisatieId, isDeleted
       FROM gebruikers
       WHERE lower(email) = ? OR gebruikerId = ?`,
      [email, decoded.gebruikerId],
    );
    const active = accounts.filter((account) => Number(account.isDeleted) === 0);
    const account =
      active.find((item) => String(item.email || "").toLowerCase() === email) ||
      active.find(
        (item) => Number(item.gebruikerId) === Number(decoded.gebruikerId),
      );

    if (!account) {
      return res.status(401).json({ message: "Ongeldige token" });
    }

    const dbRoles = await getRolesForGebruiker(account.gebruikerId);
    const roles = dbRoles.length
      ? dbRoles
      : getUserRoles({ ...decoded, role: account.role });

    req.user = {
      ...decoded,
      gebruikerId: account.gebruikerId,
      email: account.email,
      organisatieId: account.organisatieId,
      roles,
      role: primaryLegacyRole(roles) || account.role,
    };
    next();
  } catch (err) {
    console.error("Authenticatie mislukt:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

export const getMe = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId, naam, email, role
       FROM gebruikers
       WHERE gebruikerId = ? AND isDeleted = 0`,
      [req.user.gebruikerId],
    );

    if (rows.length === 0) {
      return res.status(401).json({ message: "Niet ingelogd" });
    }

    const [gebruiker] = await attachRolesToUsers(rows);

    res.json({
      gebruiker: {
        gebruikerId: gebruiker.gebruikerId,
        naam: gebruiker.naam,
        email: gebruiker.email,
        roles: gebruiker.roles,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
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

    res.json(await attachRolesToUsers(rows));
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
      "SELECT gebruikerId, naam, email FROM gebruikers WHERE lower(email) = lower(?) AND isDeleted = 0",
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

  if (String(wachtwoord).length < 3) {
    return res
      .status(400)
      .json({ message: "Wachtwoord moet minstens 3 tekens lang zijn" });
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
  const roles = normalizeRoles(req.body?.roles || req.body?.role);
  const allowedRoles = new Set(ASSIGNABLE_ROLES);

  if (userHasRole(req.user, "admin")) {
    allowedRoles.add("admin");
  }

  if (roles.length === 0 || roles.some((role) => !allowedRoles.has(role))) {
    return res.status(400).json({ message: "Ongeldige rol" });
  }

  try {
    const [existing] = await pool.query(
      `SELECT gebruikerId, role
       FROM gebruikers
       WHERE gebruikerId = ? AND organisatieId = ? AND isDeleted = 0`,
      [id, req.user.organisatieId],
    );

    if (existing.length === 0) {
      return res.status(404).json({ message: "Gebruiker niet gevonden" });
    }

    const existingRoles = await getRolesForGebruiker(existing[0].gebruikerId);
    if (
      isAdminUser({ ...existing[0], roles: existingRoles }) &&
      !userHasRole(req.user, "admin")
    ) {
      return res.status(403).json({ message: "Admin kan niet aangepast worden" });
    }

    const savedRoles = await replaceRoles(pool, existing[0].gebruikerId, roles);

    res.json({
      message: "Rollen bijgewerkt",
      gebruikerId: existing[0].gebruikerId,
      role: primaryLegacyRole(savedRoles),
      roles: savedRoles,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Kon rol niet bijwerken" });
  }
};
