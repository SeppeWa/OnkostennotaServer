import express from "express";
import "./config/env.js";
import { ensureTicketBucket } from "./config/supabase.js";
import { ensurePasswordResetColumns } from "./config/ensureSchema.js";
import onkostenroutes from "./routes/onkostenroutes.js";
import authroutes from "./routes/authRoutes.js";
import todoroutes from "./routes/todoRoutes.js";
import calendarroutes from "./routes/calendarRoutes.js";
import cors from "cors";

const app = express();

app.use(
  cors({
    origin: "http://localhost:5173",
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
  }),
);

app.use(express.json());
app.use("/api/onkosten", onkostenroutes);
app.use("/api/auth", authroutes);
app.use("/api/todo", todoroutes);
app.use("/api/calendar", calendarroutes);


app.get("/", (req, res) => {
  res.send("Server is running...");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  console.log(`✅ Server draait op poort ${PORT}`);
  try {
    await ensurePasswordResetColumns();
    await ensureTicketBucket();
  } catch (err) {
    console.error("Opstartcontroles mislukt:", err);
  }
});
