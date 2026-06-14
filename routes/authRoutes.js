import express from "express";
import {
  login,
  adminCreateUser,
  adminDeleteUser,
  authenticate,
  getAllGebruikers,
  updateGebruikerRole,
} from "../controllers/authController.js";

const router = express.Router();

import { requireAdmin } from "../middleware/auth.js";

router.post("/login", login);

// Admin routes (beveiligd met authenticate)
router.post("/admin/create-user", authenticate, requireAdmin, adminCreateUser);
router.get("/gebruikers", authenticate, requireAdmin, getAllGebruikers);
router.put(
  "/gebruikers/:id/role",
  authenticate,
  requireAdmin,
  updateGebruikerRole,
);

router.put(
  "/gebruikers/:id/delete",
  authenticate,
  requireAdmin,
  adminDeleteUser,
);

export default router;
