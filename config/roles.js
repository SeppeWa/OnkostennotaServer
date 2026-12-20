import pool from "./db.js";

export const ASSIGNABLE_ROLES = [
  "hoofdleiding",
  "leiding",
  "bestuur",
  "kassier",
];

export const ALL_ROLES = [...ASSIGNABLE_ROLES, "admin", "gebruiker"];

export const ROLE_ORDER = [
  "hoofdleiding",
  "leiding",
  "bestuur",
  "kassier",
  "admin",
  "gebruiker",
];

const KNOWN_ROLE_ASSIGNMENTS = [
  {
    email: "seppe@kljnieuwkerken.be",
    names: ["seppe wauman"],
    roles: ["hoofdleiding", "bestuur"],
  },
  {
    email: "wannes@kljnieuwkerken.be",
    names: ["wannes feys"],
    roles: ["hoofdleiding", "bestuur"],
  },
  {
    email: "emmaa@kljnieuwkerken.be",
    names: ["emma alluwe", "emma alluwé"],
    roles: ["leiding"],
  },
  {
    email: "teun@kljnieuwkerken.be",
    names: ["teun maes"],
    roles: ["leiding", "bestuur", "kassier"],
  },
];

const stripDiacritics = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

export const sortRoles = (roles) =>
  [...new Set(roles)].sort((left, right) => {
    const leftIndex = ROLE_ORDER.indexOf(left);
    const rightIndex = ROLE_ORDER.indexOf(right);
    const safeLeft = leftIndex === -1 ? ROLE_ORDER.length : leftIndex;
    const safeRight = rightIndex === -1 ? ROLE_ORDER.length : rightIndex;
    return safeLeft - safeRight || left.localeCompare(right);
  });

export const expandLegacyRole = (role) => {
  if (role === "admin") return ["admin"];
  if (role === "hoofdleiding") return ["hoofdleiding", "bestuur"];
  if (role === "kassier") return ["leiding", "bestuur", "kassier"];
  if (role === "leiding") return ["leiding"];
  if (role === "bestuur") return ["leiding", "bestuur"];
  return ["leiding", "bestuur"];
};

export const normalizeRoles = (value) => {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  const allowed = new Set(ALL_ROLES);
  const unique = [
    ...new Set(
      raw
        .map((role) => String(role || "").trim().toLowerCase())
        .filter((role) => allowed.has(role)),
    ),
  ];

  if (unique.includes("gebruiker")) {
    const next = unique.filter((role) => role !== "gebruiker");
    if (!next.includes("leiding") && !next.includes("hoofdleiding")) {
      next.push("leiding");
    }
    if (!next.includes("bestuur") && !next.includes("hoofdleiding")) {
      next.push("bestuur");
    }
    return sortRoles(next);
  }

  return sortRoles(unique);
};

export const primaryLegacyRole = (roles) => {
  if (roles.includes("admin")) return "admin";
  if (roles.includes("hoofdleiding")) return "hoofdleiding";
  if (roles.includes("kassier")) return "kassier";
  return "gebruiker";
};

export const getUserRoles = (user) => {
  if (Array.isArray(user?.roles) && user.roles.length) {
    return sortRoles(user.roles);
  }
  if (user?.role) return expandLegacyRole(user.role);
  return [];
};

export const userHasRole = (user, ...roles) => {
  const current = new Set(getUserRoles(user));
  return roles.some((role) => current.has(role));
};

export const isAdminUser = (user) => userHasRole(user, "admin");

const matchKnownAssignment = (user) => {
  const email = String(user.email || "").trim().toLowerCase();
  const naam = stripDiacritics(user.naam);

  return KNOWN_ROLE_ASSIGNMENTS.find((assignment) => {
    if (assignment.email === email) return true;
    return assignment.names.some((name) => stripDiacritics(name) === naam);
  });
};

export const defaultRolesForUser = (user) => {
  const known = matchKnownAssignment(user);
  if (known) return [...known.roles];
  if (user.role === "admin") return ["admin"];
  return expandLegacyRole(user.role);
};

export const getRolesForGebruiker = async (gebruikerId, executor = pool) => {
  const [rows] = await executor.query(
    "SELECT role FROM gebruiker_rollen WHERE gebruikerId = ?",
    [gebruikerId],
  );

  return sortRoles(rows.map((row) => row.role));
};

export const attachRolesToUsers = async (users, executor = pool) => {
  const ids = users
    .map((user) => Number(user.gebruikerId))
    .filter((id) => Number.isInteger(id) && id > 0);

  if (ids.length === 0) {
    return users.map((user) => ({
      ...user,
      roles: getUserRoles(user),
    }));
  }

  const placeholders = ids.map(() => "?").join(", ");
  const [rows] = await executor.query(
    `SELECT gebruikerId, role
     FROM gebruiker_rollen
     WHERE gebruikerId IN (${placeholders})`,
    ids,
  );

  const rolesById = {};
  for (const row of rows) {
    (rolesById[row.gebruikerId] ||= []).push(row.role);
  }

  return users.map((user) => ({
    ...user,
    roles: sortRoles(rolesById[user.gebruikerId] || getUserRoles(user)),
  }));
};

export const replaceRoles = async (executor, gebruikerId, roles) => {
  const normalized = normalizeRoles(roles);

  if (normalized.length === 0) {
    throw new Error("Minstens een rol is verplicht");
  }

  await executor.query("DELETE FROM gebruiker_rollen WHERE gebruikerId = ?", [
    gebruikerId,
  ]);
  await executor.query(
    "INSERT INTO gebruiker_rollen (gebruikerId, role) VALUES ?",
    [normalized.map((role) => [gebruikerId, role])],
  );
  await executor.query("UPDATE gebruikers SET role = ? WHERE gebruikerId = ?", [
    primaryLegacyRole(normalized),
    gebruikerId,
  ]);

  return normalized;
};

export const ensureGebruikerRollen = async () => {
  const [users] = await pool.query(
    "SELECT gebruikerId, naam, email, role FROM gebruikers WHERE isDeleted = 0",
  );
  const [existing] = await pool.query(
    "SELECT gebruikerId FROM gebruiker_rollen",
  );
  const usersWithRoles = new Set(existing.map((row) => Number(row.gebruikerId)));

  for (const user of users) {
    if (!usersWithRoles.has(Number(user.gebruikerId))) {
      await replaceRoles(pool, user.gebruikerId, defaultRolesForUser(user));
    }
  }

  const [flags] = await pool.query(
    "SELECT name FROM schema_meta WHERE name = 'gebruiker_rollen_v1'",
  );

  if (flags.length > 0) return;

  for (const user of users) {
    const known = matchKnownAssignment(user);
    if (known) {
      await replaceRoles(pool, user.gebruikerId, known.roles);
    }
  }

  await pool.query(
    "INSERT INTO schema_meta (name, appliedAt) VALUES ('gebruiker_rollen_v1', NOW())",
  );
};
