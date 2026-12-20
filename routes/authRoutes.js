import express from "express";
import {
  login,
  adminCreateUser,
  adminDeleteUser,
  authenticate,
  getMe,
  getAllGebruikers,
  updateGebruikerRole,
  forgotPassword,
  verifyResetToken,
  resetPassword,
} from "../controllers/authController.js";

const router = express.Router();

import { requireTodoManager } from "../middleware/auth.js";

router.post("/login", login);
router.get("/me", authenticate, getMe);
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
  requireTodoManager,
  updateGebruikerRole,
);

router.put(
  "/gebruikers/:id/delete",
  authenticate,
  requireTodoManager,
  adminDeleteUser,
);

export default router;
