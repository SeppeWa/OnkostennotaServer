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
import { requireKassier } from "../middleware/auth.js";
import { uploadTicket } from "../middleware/uploadTicket.js";

const router = express.Router();

router.get("/", authenticate, getAllOnkosten);

router.get("/gebruiker/:gebruikerId", authenticate, getOnkostenByGebruikerId);

router.post("/", authenticate, uploadTicket, addOnkost);
router.get("/:id/fotos", authenticate, requireKassier, getOnkostFotos);
router.get("/:id/foto", authenticate, requireKassier, getOnkostFotos);

router.put("/:id/status", authenticate, requireKassier, updateOnkostStatus);
router.put("/:id/betaal", authenticate, requireKassier, betaalOnkost);
router.put("/:id/code", authenticate, requireKassier, updateOnkostCode);

router.get("/codes", authenticate, getOnkostenCodes);
router.post("/codes", authenticate, requireKassier, addOnkostenCode);
router.delete("/codes/:code", authenticate, requireKassier, deleteOnkostenCode);

router.put("/:id/delete", authenticate, gebruikerDeleteEigenOnkost);

export default router;
