import express from "express";
import {
  getAllTodosActive,
  addTodo,
  updateStatusTodo,
  removeTodo,
  getTodoGebruikers,
  getTodoBestuurstaken,
  getBestuurstakenOverzicht,
  addBestuurstaak,
  removeBestuurstaak,
  updateBestuurstaakGebruikers,
  updateGebruikerBestuurstaken,
} from "../controllers/todoController.js";
import { authenticate } from "../controllers/authController.js";
import { requireTodoManager } from "../middleware/auth.js";

const router = express.Router();

router.get("/gebruikers", authenticate, getTodoGebruikers);
router.get("/bestuurstaken", authenticate, getTodoBestuurstaken);
router.get("/bestuurstaken/overzicht", authenticate, getBestuurstakenOverzicht);
router.post("/bestuurstaken", authenticate, requireTodoManager, addBestuurstaak);
router.put(
  "/bestuurstaken/gebruiker/:gebruikerId",
  authenticate,
  requireTodoManager,
  updateGebruikerBestuurstaken,
);
router.put(
  "/bestuurstaken/:id/gebruikers",
  authenticate,
  requireTodoManager,
  updateBestuurstaakGebruikers,
);
router.delete(
  "/bestuurstaken/:id",
  authenticate,
  requireTodoManager,
  removeBestuurstaak,
);
router.get("/", authenticate, getAllTodosActive);
router.post("/", authenticate, requireTodoManager, addTodo);
router.put("/:id/status", authenticate, updateStatusTodo);
router.put("/:id/delete", authenticate, requireTodoManager, removeTodo);

export default router;
