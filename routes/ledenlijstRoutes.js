import express from "express";
import {
  getLedenlijst,
  uploadLedenlijstExcel,
} from "../controllers/ledenlijstController.js";
import { authenticate } from "../controllers/authController.js";
import { requireTodoManager } from "../middleware/auth.js";
import { uploadLedenlijst } from "../middleware/uploadLedenlijst.js";

const router = express.Router();

router.get("/", authenticate, getLedenlijst);
router.post(
  "/",
  authenticate,
  requireTodoManager,
  uploadLedenlijst,
  uploadLedenlijstExcel,
);

export default router;
