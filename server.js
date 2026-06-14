import express from "express";
import dotenv from "dotenv";
import onkostenroutes from "./routes/onkostenroutes.js";
import authroutes from "./routes/authRoutes.js";
import todoroutes from "./routes/todoRoutes.js";
import cors from "cors";

dotenv.config();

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

app.get("/", (req, res) => {
  res.send("Server is running...");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ Server draait op poort ${PORT}`));
