import express from "express";
import {
  getKuislijst,
  getKuislijstRondom,
  updateKuisbeurt,
} from "../controllers/kuislijstController.js";
import { authenticate } from "../controllers/authController.js";
import { requireTodoManager } from "../middleware/auth.js";

const router = express.Router();

router.get("/", authenticate, getKuislijst);
router.get("/rondom", authenticate, getKuislijstRondom);
router.put("/", authenticate, requireTodoManager, updateKuisbeurt);

export default router;
