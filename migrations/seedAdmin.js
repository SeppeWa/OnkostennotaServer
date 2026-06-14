// scripts/seedAdmin.js
import dotenv from "dotenv";
dotenv.config();

import pool from "../config/db.js";
import bcrypt from "bcrypt";

const run = async () => {
  const organisatieNaam = "KLJ Sint Gilllis";
  const adminNaam = "Sint gillis Admin";
  const adminEmail = "admin@sintgillis.be";
  const adminWachtwoord = "azerty"; 
  const role = "admin";

  const [orgRows] = await pool.query(
    "SELECT id FROM organisaties WHERE naam = ?",
    [organisatieNaam]
  );

  let organisatieId;
  if (orgRows.length === 0) {
    const [orgResult] = await pool.query(
      "INSERT INTO organisaties (naam) VALUES (?)",
      [organisatieNaam]
    );
    organisatieId = orgResult.insertId;
  } else {
    organisatieId = orgRows[0].id;
  }

  // 2️⃣ Check of admin al bestaat
  const [existing] = await pool.query(
    "SELECT gebruikerId FROM gebruikers WHERE email = ?",
    [adminEmail]
  );

  if (existing.length > 0) {
    console.log("✅ Admin bestaat al, niets gewijzigd.");
    process.exit(0);
  }

  // 3️⃣ Hash wachtwoord
  const hashedPassword = await bcrypt.hash(adminWachtwoord, 10);

  // 4️⃣ Admin aanmaken
  await pool.query(
    `INSERT INTO gebruikers
     (naam, email, wachtwoord, role, organisatieId)
     VALUES (?, ?, ?, ?, ?)`,
    [adminNaam, adminEmail, hashedPassword, role, organisatieId]
  );

  console.log("✅ Admin succesvol aangemaakt:");
  console.log({
    email: adminEmail,
    wachtwoord: adminWachtwoord,
    organisatieId
  });

  process.exit(0);
};

run().catch((err) => {
  console.error("❌ Seed error:", err);
  process.exit(1);
});