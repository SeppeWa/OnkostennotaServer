import express from "express";
import {
  getAllOnkosten,
  addOnkost,
  getOnkostFotos,
  getOnkostenByGebruikerId,
  updateOnkostStatus,
  betaalOnkost,
  gebruikerDeleteEigenOnkost,
  getOnkostenCodes,
  addOnkostenCode,
  deleteOnkostenCode,
  updateOnkostCode,
} from "../controllers/onkostenController.js";

import { authenticate } from "../controllers/authController.js";
import { requireAdminOfKassier } from "../middleware/auth.js";
import { uploadTicket } from "../middleware/uploadTicket.js";

const router = express.Router();

router.get("/", authenticate, getAllOnkosten);

router.get("/gebruiker/:gebruikerId", authenticate, getOnkostenByGebruikerId);

router.post("/", authenticate, uploadTicket, addOnkost);
router.get("/:id/fotos", authenticate, getOnkostFotos);
router.get("/:id/foto", authenticate, getOnkostFotos);

router.put("/:id/status", authenticate, requireAdminOfKassier, updateOnkostStatus);
router.put("/:id/betaal", authenticate, requireAdminOfKassier, betaalOnkost);
router.put("/:id/code", authenticate, requireAdminOfKassier, updateOnkostCode);

router.get("/codes", authenticate, getOnkostenCodes);
router.post("/codes", authenticate, requireAdminOfKassier, addOnkostenCode);
router.delete("/codes/:code", authenticate, requireAdminOfKassier, deleteOnkostenCode);

router.put("/:id/delete", authenticate, gebruikerDeleteEigenOnkost);

export default router;
