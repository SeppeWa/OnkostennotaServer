import express from "express";
import {
  login,
  adminCreateUser,
  adminDeleteUser,
  authenticate,
  getAllGebruikers,
  updateGebruikerRole,
  forgotPassword,
  verifyResetToken,
  resetPassword,
} from "../controllers/authController.js";

const router = express.Router();

import { requireAdmin, requireTodoManager } from "../middleware/auth.js";

router.post("/login", login);
router.post("/forgot-password", forgotPassword);
router.get("/reset-password", verifyResetToken);
router.post("/reset-password", resetPassword);

router.post(
  "/admin/create-user",
  authenticate,
  requireTodoManager,
  adminCreateUser,
);
router.get("/gebruikers", authenticate, requireTodoManager, getAllGebruikers);
router.put(
  "/gebruikers/:id/role",
  authenticate,
  requireAdmin,
  updateGebruikerRole,
);

router.put(
  "/gebruikers/:id/delete",
  authenticate,
  requireTodoManager,
  adminDeleteUser,
);

export default router;
