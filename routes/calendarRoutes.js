import express from "express";
import { getUpcomingCalendarEvents } from "../controllers/calendarController.js";
import { authenticate } from "../controllers/authController.js";

const router = express.Router();

router.get("/", authenticate, getUpcomingCalendarEvents);

export default router;
