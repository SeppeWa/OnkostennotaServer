import "./config/network.js";
import express from "express";
import "./config/env.js";
import pool from "./config/db.js";
import { ensureTicketBucket } from "./config/supabase.js";
import { ensureDatabase } from "./config/schema.js";
import {
  ensurePasswordResetColumns,
  ensureOnkostenPaymentColumns,
  ensureGebruikerRollen,
  ensureLedenlijstTables,
} from "./config/ensureSchema.js";
import onkostenroutes from "./routes/onkostenroutes.js";
import authroutes from "./routes/authRoutes.js";
import todoroutes from "./routes/todoRoutes.js";
import calendarroutes from "./routes/calendarRoutes.js";
import kuislijstRoutes from "./routes/kuislijstRoutes.js";
import ledenlijstRoutes from "./routes/ledenlijstRoutes.js";
import poefRoutes from "./routes/poefRoutes.js";
import cors from "cors";
import { getMailMethod } from "./config/mail.js";

const app = express();
app.set("trust proxy", 1);

const normalizeOrigin = (value) => value.trim().replace(/\/+$/, "");

const buildAllowedOrigins = () => {
  const raw = [
    process.env.FRONTEND_URL || "",
    ...(process.env.CORS_ORIGINS || "").split(","),
  ]
    .map(normalizeOrigin)
    .filter(Boolean);

  if (process.env.NODE_ENV !== "production" || raw.length === 0) {
    raw.push("http://localhost:5173");
  }

  return new Set(raw);
};

const allowedOrigins = buildAllowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(normalizeOrigin(origin))) {
        return callback(null, true);
      }
      return callback(new Error(`CORS geblokkeerd voor origin: ${origin}`));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

app.use(express.json());
app.use("/api/onkosten", onkostenroutes);
app.use("/api/auth", authroutes);
app.use("/api/todo", todoroutes);
app.use("/api/calendar", calendarroutes);
app.use("/api/kuislijst", kuislijstRoutes);
app.use("/api/ledenlijst", ledenlijstRoutes);
app.use("/api/poef", poefRoutes);

app.get("/", (_req, res) => {
  res.send("Server is running...");
});

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch (err) {
    console.error("Health check mislukt:", err);
    res.status(503).json({ ok: false });
  }
});

app.use((err, _req, res, next) => {
  if (!err) return next();
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ message: "Ongeldige JSON in aanvraag." });
  }
  if (typeof err.message === "string" && err.message.startsWith("CORS geblokkeerd")) {
    return res.status(403).json({ message: err.message });
  }
  console.error("Onverwerkte fout:", err);
  return res.status(500).json({ message: "Interne serverfout" });
});

const PORT = process.env.PORT || 3000;

const startServer = async () => {
  try {
    await ensureDatabase();
    await ensurePasswordResetColumns();
    await ensureOnkostenPaymentColumns();
    await ensureGebruikerRollen();
    await ensureLedenlijstTables();
    await ensureTicketBucket();
  } catch (err) {
    console.error("❌ Opstartcontroles mislukt:", err);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`✅ Server draait op poort ${PORT}`);
    console.log(`🌐 Toegestane CORS origins: ${[...allowedOrigins].join(", ")}`);
    console.log(`✉️  Mail verzenden via: ${getMailMethod()}`);
  });
};

startServer();
