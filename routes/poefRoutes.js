import express from "express";
import {
  getPoefToegang,
  getPoef,
  addPoefItem,
  setPoefItemGearchiveerd,
  boekDrank,
  boekBetaling,
  boekOudePoef,
  deletePoefBoeking,
} from "../controllers/poefController.js";
import { authenticate } from "../controllers/authController.js";
import { requirePoefBeheerder } from "../middleware/auth.js";

const router = express.Router();

// Mag de ingelogde gebruiker de poef zien? (voor het menu in de frontend)
router.get("/toegang", authenticate, getPoefToegang);

// De volledige poef is enkel voor de drankverantwoordelijke(n) en admins.
router.use(authenticate, requirePoefBeheerder);

router.get("/", getPoef);

router.post("/boekingen/drank", boekDrank);
router.post("/boekingen/betaling", boekBetaling);
router.post("/boekingen/oud", boekOudePoef);
router.delete("/boekingen/:id", deletePoefBoeking);

// :groep is leden, dranken of evenementen (gecontroleerd in de controller).
router.post("/:groep", addPoefItem);
router.put("/:groep/:id", setPoefItemGearchiveerd);

export default router;
