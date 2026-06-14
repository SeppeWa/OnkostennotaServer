import mysql from "mysql2/promise";
import { getRequiredEnv } from "./env.js";

const pool = mysql.createPool({
  host: getRequiredEnv("DB_HOST"),
  user: getRequiredEnv("DB_USER"),
  password: getRequiredEnv("DB_PASSWORD"),
  database: getRequiredEnv("DB_NAME"),
});

export default pool;
