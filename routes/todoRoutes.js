import express from "express";
import {
  getAllTodosActive,
  addTodo,
  updateStatusTodo,
  removeTodo,
  getTodoGebruikers,
  getTodoBestuurstaken,
  addBestuurstaak,
  removeBestuurstaak,
  updateBestuurstaakGebruikers,
} from "../controllers/todoController.js";
import { authenticate } from "../controllers/authController.js";
import { requireAdmin } from "../middleware/auth.js";

const router = express.Router();

router.get("/gebruikers", authenticate, getTodoGebruikers);
router.get("/bestuurstaken", authenticate, getTodoBestuurstaken);
router.post("/bestuurstaken", authenticate, requireAdmin, addBestuurstaak);
router.put(
  "/bestuurstaken/:id/gebruikers",
  authenticate,
  requireAdmin,
  updateBestuurstaakGebruikers,
);
router.delete(
  "/bestuurstaken/:id",
  authenticate,
  requireAdmin,
  removeBestuurstaak,
);
router.get("/", authenticate, getAllTodosActive);
router.post("/", authenticate, addTodo);
router.put("/:id/status", authenticate, updateStatusTodo);
router.put("/:id/delete", authenticate, removeTodo);

export default router;
