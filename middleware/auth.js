import { userHasRole } from "../config/roles.js";
import { heeftPoefToegang } from "../config/poef.js";

/**
 * Require that a user is authenticated (req.user must exist).
 * (Je hebt al authenticate(), dit is puur extra guard.)
 */
export const requireAuth = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Niet ingelogd" });
  }
  next();
};

/**
 * Allow only specific roles.
 * Usage: requireRoles("admin") or requireRoles("admin", "kassier")
 */
export const requireRoles = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Niet ingelogd" });
    }
    if (!userHasRole(req.user, ...allowedRoles)) {
      return res.status(403).json({ message: "Toegang geweigerd" });
    }
    next();
  };
};

/**
 * Convenience helpers
 */
export const requireAdmin = requireRoles("admin");
export const requireHoofdleiding = requireRoles("hoofdleiding");
export const requireKassier = requireRoles("kassier");
export const requireAdminOfKassier = requireRoles("admin", "kassier");
export const requireTodoManager = requireRoles("admin", "hoofdleiding");

/**
 * Poef: admins en wie de bestuurstaak "Drankverantwoordelijke" heeft.
 */
export const requirePoefBeheerder = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Niet ingelogd" });
  }
  try {
    if (!(await heeftPoefToegang(req.user))) {
      return res.status(403).json({ message: "Toegang geweigerd" });
    }
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

/**
 * Multi-tenant helper:
 * Require that the resource belongs to the same organisatie as the user.
 *
 * Je gebruikt dit wanneer je via param een gebruikerId meekrijgt en wil checken:
 * - "Mag ik onkosten van gebruiker X bekijken?"
 *
 * getOrgIdForResource: async function(req) => organisatieId (number)
 */
export const requireSameOrganisatie = (getOrgIdForResource) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ message: "Niet ingelogd" });
      }

      const resourceOrgId = await getOrgIdForResource(req);

      if (!resourceOrgId) {
        return res.status(404).json({ message: "Resource niet gevonden" });
      }

      if (Number(resourceOrgId) !== Number(req.user.organisatieId)) {
        return res.status(403).json({ message: "Niet jouw organisatie" });
      }

      next();
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Server error" });
    }
  };
};
