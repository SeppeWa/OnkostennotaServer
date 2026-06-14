import pool from "../config/db.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { getRequiredEnv } from "../config/env.js";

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
  const { naam, email, wachtwoord, role } = req.body;
  const allowedRoles = ["gebruiker", "kassier", "hoofdleiding"];

  if (role && !allowedRoles.includes(role)) {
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

    await pool.query(
      `INSERT INTO gebruikers 
       (naam, email, wachtwoord, role, organisatieId, isDeleted)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        naam,
        email,
        hashedPassword,
        role || "gebruiker",
        req.user.organisatieId,
        0,
      ],
    );

    res.json({ message: "Gebruiker succesvol aangemaakt" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

export const adminDeleteUser = async (req, res) => {
  const { id } = req.params;

  try {
    const [existing] = await pool.query(
      "SELECT gebruikerId FROM gebruikers WHERE gebruikerId = ? AND organisatieId = ? AND isDeleted = 0",
      [id, req.user.organisatieId],
    );
    if (existing.length === 0) {
      return res.status(404).json({ message: "Gebruiker niet gevonden" });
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
