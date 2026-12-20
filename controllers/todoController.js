import pool from "../config/db.js";
import {
  FIXED_BESTUURSTAKEN,
  ensureFixedBestuurstakenForOrganisatie,
} from "../config/bestuurstaken.js";
import { attachRolesToUsers, userHasRole } from "../config/roles.js";

const TODO_STATUS = {
  ACTIEF: "ACTIEF",
  AFGEROND: "AFGEROND",
};

const TODO_MANAGER_ROLES = new Set(["admin", "hoofdleiding"]);

const isTodoManager = (user) => userHasRole(user, ...TODO_MANAGER_ROLES);

const isAssignedToUser = async (todo, user) => {
  const userId = Number(user?.gebruikerId);
  if (!Number.isInteger(userId) || userId <= 0) return false;

  const assignedDirectly = (todo.assignedGebruikers || []).some(
    (item) => Number(item.gebruikerId) === userId,
  );
  if (assignedDirectly) return true;

  const bestuurstaakIds = (todo.assignedBestuurstaken || [])
    .map((item) => Number(item.id))
    .filter((id) => Number.isInteger(id) && id > 0);

  if (bestuurstaakIds.length === 0) return false;

  const placeholders = bestuurstaakIds.map(() => "?").join(", ");
  const [rows] = await pool.query(
    `SELECT 1
     FROM bestuurstaak_gebruikers
     WHERE gebruikerId = ?
       AND bestuurstaakId IN (${placeholders})
     LIMIT 1`,
    [userId, ...bestuurstaakIds],
  );

  return rows.length > 0;
};

const normalizeIdList = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );

const normalizeText = (value) => (value ?? "").toString().trim();

const fixedBestuurstakenPlaceholders = () =>
  FIXED_BESTUURSTAKEN.map(() => "?").join(", ");

const parseJsonArray = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch (err) {
    return [];
  }
};

const parseJsonObject = (value) => {
  try {
    return typeof value === "string" ? JSON.parse(value) : value || null;
  } catch (err) {
    return null;
  }
};

const normalizeTodoRow = (row) => {
  const assignedGebruikers = parseJsonArray(row.assignedGebruikers).filter(
    (item) => item && item.gebruikerId,
  );
  const assignedBestuurstaken = parseJsonArray(row.assignedBestuurstaken).filter(
    (item) => item && item.id,
  );

  return {
    ...row,
    assignedGebruikers,
    assignedBestuurstaken,
    afgerondDoor: parseJsonObject(row.afgerondDoor),
    gebruikerIds: assignedGebruikers.map((item) => item.gebruikerId),
    bestuurstaakIds: assignedBestuurstaken.map((item) => item.id),
  };
};

const todoSelect = `
  SELECT
    t.id,
    t.organisatieId,
    t.omschrijving,
    t.status,
    t.aangemaakt_op,
    t.deadline_tekst,
    t.afgerond_op,
    t.isDeleted,
    CASE
      WHEN afgerondDoor.gebruikerId IS NOT NULL THEN JSON_OBJECT(
        'gebruikerId', afgerondDoor.gebruikerId,
        'naam', afgerondDoor.naam,
        'email', afgerondDoor.email
      )
      ELSE NULL
    END AS afgerondDoor,
    (
      SELECT COALESCE(
        JSON_ARRAYAGG(
          JSON_OBJECT(
            'gebruikerId', g.gebruikerId,
            'naam', g.naam,
            'email', g.email
          )
        ),
        JSON_ARRAY()
      )
      FROM todo_gebruikers tg
      JOIN gebruikers g
        ON g.gebruikerId = tg.gebruikerId
       AND g.organisatieId = t.organisatieId
       AND g.isDeleted = 0
      WHERE tg.todoId = t.id
    ) AS assignedGebruikers,
    (
      SELECT COALESCE(
        JSON_ARRAYAGG(
          JSON_OBJECT(
            'id', bt.id,
            'naam', bt.naam
          )
        ),
        JSON_ARRAY()
      )
      FROM todo_bestuurstaken tbt
      JOIN bestuurstaken bt
        ON bt.id = tbt.bestuurstaakId
       AND bt.organisatieId = t.organisatieId
       AND bt.isDeleted = 0
      WHERE tbt.todoId = t.id
    ) AS assignedBestuurstaken
  FROM todos t
  LEFT JOIN gebruikers afgerondDoor
    ON afgerondDoor.gebruikerId = t.afgerondDoorId
   AND afgerondDoor.organisatieId = t.organisatieId
`;

const getTodoById = async (executor, todoId, organisatieId) => {
  const [rows] = await executor.query(
    `${todoSelect}
     WHERE t.id = ? AND t.organisatieId = ? AND t.isDeleted = 0`,
    [todoId, organisatieId],
  );

  return rows.length > 0 ? normalizeTodoRow(rows[0]) : null;
};

const validateGebruikers = async (connection, gebruikerIds, organisatieId) => {
  if (gebruikerIds.length === 0) return true;

  const placeholders = gebruikerIds.map(() => "?").join(", ");
  const [gebruikers] = await connection.query(
    `SELECT gebruikerId
     FROM gebruikers
     WHERE gebruikerId IN (${placeholders})
       AND organisatieId = ?
       AND isDeleted = 0`,
    [...gebruikerIds, organisatieId],
  );

  return gebruikers.length === gebruikerIds.length;
};

const validateBestuurstaken = async (connection, bestuurstaakIds, organisatieId) => {
  if (bestuurstaakIds.length === 0) return true;

  const placeholders = bestuurstaakIds.map(() => "?").join(", ");
  const [taken] = await connection.query(
    `SELECT id
     FROM bestuurstaken
     WHERE id IN (${placeholders})
       AND organisatieId = ?
       AND isDeleted = 0`,
    [...bestuurstaakIds, organisatieId],
  );

  return taken.length === bestuurstaakIds.length;
};

export const getTodoGebruikers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId, naam, email, role
       FROM gebruikers
       WHERE organisatieId = ? AND isDeleted = 0
       ORDER BY naam ASC`,
      [req.user.organisatieId],
    );

    res.json(await attachRolesToUsers(rows));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const getTodoBestuurstaken = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
         bt.id,
         bt.naam,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN g.gebruikerId IS NOT NULL THEN JSON_OBJECT(
                 'gebruikerId', g.gebruikerId,
                 'naam', g.naam
               )
             END
           ),
           JSON_ARRAY()
         ) AS leden
       FROM bestuurstaken bt
       LEFT JOIN bestuurstaak_gebruikers btg ON btg.bestuurstaakId = bt.id
       LEFT JOIN gebruikers g
         ON g.gebruikerId = btg.gebruikerId
        AND g.organisatieId = bt.organisatieId
        AND g.isDeleted = 0
       WHERE bt.organisatieId = ? AND bt.isDeleted = 0
       GROUP BY bt.id, bt.naam
       ORDER BY bt.naam ASC`,
      [req.user.organisatieId],
    );

    res.json(
      rows.map((row) => ({
        ...row,
        leden: parseJsonArray(row.leden).filter((item) => item && item.gebruikerId),
      })),
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const getBestuurstakenOverzicht = async (req, res) => {
  try {
    await ensureFixedBestuurstakenForOrganisatie(pool, req.user.organisatieId);

    const fixedPlaceholders = fixedBestuurstakenPlaceholders();
    const [bestuurstaken] = await pool.query(
      `SELECT MIN(id) AS id, naam
       FROM bestuurstaken
       WHERE organisatieId = ?
         AND isDeleted = 0
         AND naam IN (${fixedPlaceholders})
       GROUP BY naam
       ORDER BY array_position(ARRAY[${fixedPlaceholders}]::varchar[], naam)`,
      [req.user.organisatieId, ...FIXED_BESTUURSTAKEN, ...FIXED_BESTUURSTAKEN],
    );

    const [gebruikers] = await pool.query(
      `SELECT
         g.gebruikerId,
         g.naam,
         g.email,
         g.role,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN bt.id IS NOT NULL THEN JSON_OBJECT(
                 'id', bt.id,
                 'naam', bt.naam
               )
             END
           ),
           JSON_ARRAY()
         ) AS bestuurstaken
       FROM gebruikers g
       LEFT JOIN bestuurstaak_gebruikers btg
         ON btg.gebruikerId = g.gebruikerId
       LEFT JOIN bestuurstaken bt
         ON bt.id = btg.bestuurstaakId
        AND bt.organisatieId = g.organisatieId
        AND bt.isDeleted = 0
        AND bt.naam IN (${fixedPlaceholders})
       WHERE g.organisatieId = ?
         AND g.isDeleted = 0
         AND g.role <> 'admin'
       GROUP BY g.gebruikerId, g.naam, g.email, g.role
       ORDER BY g.naam ASC`,
      [...FIXED_BESTUURSTAKEN, req.user.organisatieId],
    );

    const gebruikersMetRollen = await attachRolesToUsers(
      gebruikers
        .filter((gebruiker) => !userHasRole(gebruiker, "admin"))
        .map((gebruiker) => ({
          ...gebruiker,
          bestuurstaken: parseJsonArray(gebruiker.bestuurstaken).filter(
            (taak) => taak && taak.id,
          ),
        })),
    );

    res.json({
      bestuurstaken,
      gebruikers: gebruikersMetRollen,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addBestuurstaak = async (req, res) => {
  const normalizedNaam = normalizeText(req.body?.naam);
  const normalizedGebruikerIds = normalizeIdList(req.body?.gebruikerIds);

  if (!normalizedNaam) {
    return res.status(400).json({ message: "Naam is verplicht" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const validGebruikers = await validateGebruikers(
      connection,
      normalizedGebruikerIds,
      req.user.organisatieId,
    );

    if (!validGebruikers) {
      await connection.rollback();
      return res
        .status(400)
        .json({ message: "Een of meer gebruikers zijn ongeldig" });
    }

    const [result] = await connection.query(
      `INSERT INTO bestuurstaken (organisatieId, naam, isDeleted)
       VALUES (?, ?, 0)`,
      [req.user.organisatieId, normalizedNaam],
    );

    if (normalizedGebruikerIds.length > 0) {
      const values = normalizedGebruikerIds.map((gebruikerId) => [
        result.insertId,
        gebruikerId,
      ]);

      await connection.query(
        `INSERT INTO bestuurstaak_gebruikers (bestuurstaakId, gebruikerId)
         VALUES ?`,
        [values],
      );
    }

    await connection.commit();

    const [createdRows] = await pool.query(
      `SELECT
         bt.id,
         bt.naam,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN g.gebruikerId IS NOT NULL THEN JSON_OBJECT(
                 'gebruikerId', g.gebruikerId,
                 'naam', g.naam
               )
             END
           ),
           JSON_ARRAY()
         ) AS leden
       FROM bestuurstaken bt
       LEFT JOIN bestuurstaak_gebruikers btg ON btg.bestuurstaakId = bt.id
       LEFT JOIN gebruikers g
         ON g.gebruikerId = btg.gebruikerId
        AND g.organisatieId = bt.organisatieId
        AND g.isDeleted = 0
       WHERE bt.id = ? AND bt.organisatieId = ?
       GROUP BY bt.id, bt.naam`,
      [result.insertId, req.user.organisatieId],
    );

    const created = createdRows[0];

    res.status(201).json({
      id: created.id,
      naam: created.naam,
      leden: parseJsonArray(created.leden).filter((item) => item && item.gebruikerId),
    });
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database insert error" });
  } finally {
    connection.release();
  }
};

export const removeBestuurstaak = async (req, res) => {
  const { id } = req.params;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [result] = await connection.query(
      `UPDATE bestuurstaken
       SET isDeleted = 1
       WHERE id = ? AND organisatieId = ? AND isDeleted = 0`,
      [id, req.user.organisatieId],
    );

    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Bestuurstaak niet gevonden" });
    }

    await connection.query(
      `DELETE FROM bestuurstaak_gebruikers
       WHERE bestuurstaakId = ?`,
      [id],
    );

    await connection.query(
      `DELETE FROM todo_bestuurstaken
       WHERE bestuurstaakId = ?`,
      [id],
    );

    await connection.commit();
    res.json({ message: "Bestuurstaak verwijderd" });
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database delete error" });
  } finally {
    connection.release();
  }
};

export const updateBestuurstaakGebruikers = async (req, res) => {
  const { id } = req.params;
  const normalizedGebruikerIds = normalizeIdList(req.body?.gebruikerIds);
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [taken] = await connection.query(
      `SELECT id, naam
       FROM bestuurstaken
       WHERE id = ? AND organisatieId = ? AND isDeleted = 0`,
      [id, req.user.organisatieId],
    );

    if (taken.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Bestuurstaak niet gevonden" });
    }

    const validGebruikers = await validateGebruikers(
      connection,
      normalizedGebruikerIds,
      req.user.organisatieId,
    );

    if (!validGebruikers) {
      await connection.rollback();
      return res
        .status(400)
        .json({ message: "Een of meer gebruikers zijn ongeldig" });
    }

    await connection.query(
      `DELETE FROM bestuurstaak_gebruikers
       WHERE bestuurstaakId = ?`,
      [id],
    );

    if (normalizedGebruikerIds.length > 0) {
      const values = normalizedGebruikerIds.map((gebruikerId) => [
        Number(id),
        gebruikerId,
      ]);

      await connection.query(
        `INSERT INTO bestuurstaak_gebruikers (bestuurstaakId, gebruikerId)
         VALUES ?`,
        [values],
      );
    }

    await connection.commit();

    const [updatedRows] = await pool.query(
      `SELECT
         bt.id,
         bt.naam,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN g.gebruikerId IS NOT NULL THEN JSON_OBJECT(
                 'gebruikerId', g.gebruikerId,
                 'naam', g.naam
               )
             END
           ),
           JSON_ARRAY()
         ) AS leden
       FROM bestuurstaken bt
       LEFT JOIN bestuurstaak_gebruikers btg ON btg.bestuurstaakId = bt.id
       LEFT JOIN gebruikers g
         ON g.gebruikerId = btg.gebruikerId
        AND g.organisatieId = bt.organisatieId
        AND g.isDeleted = 0
       WHERE bt.id = ? AND bt.organisatieId = ?
       GROUP BY bt.id, bt.naam`,
      [id, req.user.organisatieId],
    );

    const updated = updatedRows[0];

    res.json({
      id: updated.id,
      naam: updated.naam,
      leden: parseJsonArray(updated.leden).filter((item) => item && item.gebruikerId),
    });
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  } finally {
    connection.release();
  }
};

export const updateGebruikerBestuurstaken = async (req, res) => {
  const gebruikerId = Number(req.params.gebruikerId);
  const normalizedBestuurstaakIds = normalizeIdList(req.body?.bestuurstaakIds);

  if (!Number.isInteger(gebruikerId) || gebruikerId <= 0) {
    return res.status(400).json({ message: "Ongeldige gebruiker" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    await ensureFixedBestuurstakenForOrganisatie(connection, req.user.organisatieId);

    const [gebruikers] = await connection.query(
      `SELECT gebruikerId, naam, email, role
       FROM gebruikers
       WHERE gebruikerId = ?
         AND organisatieId = ?
         AND isDeleted = 0
         AND role <> 'admin'`,
      [gebruikerId, req.user.organisatieId],
    );

    if (gebruikers.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Gebruiker niet gevonden" });
    }

    if (normalizedBestuurstaakIds.length > 0) {
      const idPlaceholders = normalizedBestuurstaakIds.map(() => "?").join(", ");
      const fixedPlaceholders = fixedBestuurstakenPlaceholders();
      const [taken] = await connection.query(
        `SELECT id
         FROM bestuurstaken
         WHERE id IN (${idPlaceholders})
           AND organisatieId = ?
           AND isDeleted = 0
           AND naam IN (${fixedPlaceholders})`,
        [
          ...normalizedBestuurstaakIds,
          req.user.organisatieId,
          ...FIXED_BESTUURSTAKEN,
        ],
      );

      if (taken.length !== normalizedBestuurstaakIds.length) {
        await connection.rollback();
        return res
          .status(400)
          .json({ message: "Een of meer bestuurstaken zijn ongeldig" });
      }
    }

    const fixedPlaceholders = fixedBestuurstakenPlaceholders();
    await connection.query(
      `DELETE FROM bestuurstaak_gebruikers AS btg
       USING bestuurstaken AS bt
       WHERE bt.id = btg.bestuurstaakId
         AND btg.gebruikerId = ?
         AND bt.organisatieId = ?
         AND bt.naam IN (${fixedPlaceholders})`,
      [gebruikerId, req.user.organisatieId, ...FIXED_BESTUURSTAKEN],
    );

    if (normalizedBestuurstaakIds.length > 0) {
      const values = normalizedBestuurstaakIds.map((bestuurstaakId) => [
        bestuurstaakId,
        gebruikerId,
      ]);

      await connection.query(
        `INSERT IGNORE INTO bestuurstaak_gebruikers (bestuurstaakId, gebruikerId)
         VALUES ?`,
        [values],
      );
    }

    const [updatedRows] = await connection.query(
      `SELECT
         g.gebruikerId,
         g.naam,
         g.email,
         g.role,
         COALESCE(
           JSON_ARRAYAGG(
             CASE
               WHEN bt.id IS NOT NULL THEN JSON_OBJECT(
                 'id', bt.id,
                 'naam', bt.naam
               )
             END
           ),
           JSON_ARRAY()
         ) AS bestuurstaken
       FROM gebruikers g
       LEFT JOIN bestuurstaak_gebruikers btg
         ON btg.gebruikerId = g.gebruikerId
       LEFT JOIN bestuurstaken bt
         ON bt.id = btg.bestuurstaakId
        AND bt.organisatieId = g.organisatieId
        AND bt.isDeleted = 0
        AND bt.naam IN (${fixedPlaceholders})
       WHERE g.gebruikerId = ?
         AND g.organisatieId = ?
         AND g.isDeleted = 0
         AND g.role <> 'admin'
       GROUP BY g.gebruikerId, g.naam, g.email, g.role`,
      [...FIXED_BESTUURSTAKEN, gebruikerId, req.user.organisatieId],
    );

    await connection.commit();

    const updated = updatedRows[0];

    const [updatedWithRoles] = await attachRolesToUsers(
      [
        {
          ...updated,
          bestuurstaken: parseJsonArray(updated.bestuurstaken).filter(
            (taak) => taak && taak.id,
          ),
        },
      ],
      connection,
    );

    res.json(updatedWithRoles);
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  } finally {
    connection.release();
  }
};

export const getAllTodosActive = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `${todoSelect}
       WHERE t.isDeleted = 0 AND t.organisatieId = ?
       ORDER BY
         CASE WHEN t.status = ? THEN 0 ELSE 1 END,
         t.aangemaakt_op DESC,
         t.id DESC`,
      [req.user.organisatieId, TODO_STATUS.ACTIEF],
    );

    res.json(rows.map(normalizeTodoRow));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addTodo = async (req, res) => {
  const omschrijving = normalizeText(req.body?.omschrijving);
  const deadlineTekst = normalizeText(req.body?.deadline_tekst) || null;
  const normalizedGebruikerIds = normalizeIdList(req.body?.gebruikerIds);
  const normalizedBestuurstaakIds = normalizeIdList(req.body?.bestuurstaakIds);

  if (!omschrijving) {
    return res.status(400).json({ error: "Omschrijving is verplicht." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const validGebruikers = await validateGebruikers(
      connection,
      normalizedGebruikerIds,
      req.user.organisatieId,
    );

    if (!validGebruikers) {
      await connection.rollback();
      return res
        .status(400)
        .json({ message: "Een of meer gebruikers zijn ongeldig" });
    }

    const validBestuurstaken = await validateBestuurstaken(
      connection,
      normalizedBestuurstaakIds,
      req.user.organisatieId,
    );

    if (!validBestuurstaken) {
      await connection.rollback();
      return res
        .status(400)
        .json({ message: "Een of meer bestuurstaken zijn ongeldig" });
    }

    const [result] = await connection.query(
      `INSERT INTO todos (
         organisatieId,
         omschrijving,
         status,
         deadline_tekst,
         isDeleted
       ) VALUES (?, ?, ?, ?, 0)`,
      [req.user.organisatieId, omschrijving, TODO_STATUS.ACTIEF, deadlineTekst],
    );

    if (normalizedGebruikerIds.length > 0) {
      const values = normalizedGebruikerIds.map((gebruikerId) => [
        result.insertId,
        gebruikerId,
      ]);

      await connection.query(
        `INSERT INTO todo_gebruikers (todoId, gebruikerId)
         VALUES ?`,
        [values],
      );
    }

    if (normalizedBestuurstaakIds.length > 0) {
      const values = normalizedBestuurstaakIds.map((bestuurstaakId) => [
        result.insertId,
        bestuurstaakId,
      ]);

      await connection.query(
        `INSERT INTO todo_bestuurstaken (todoId, bestuurstaakId)
         VALUES ?`,
        [values],
      );
    }

    const created = await getTodoById(connection, result.insertId, req.user.organisatieId);

    await connection.commit();
    res.status(201).json(created);
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      console.error(rollbackErr);
    }
    console.error(err);
    res.status(500).json({ error: "Database insert error" });
  } finally {
    connection.release();
  }
};

export const updateStatusTodo = async (req, res) => {
  const { id } = req.params;
  const requestedStatus = normalizeText(req.body?.status).toUpperCase();

  if (!Object.values(TODO_STATUS).includes(requestedStatus)) {
    return res.status(400).json({ message: "Ongeldige status" });
  }

  try {
    const current = await getTodoById(pool, id, req.user.organisatieId);

    if (!current) {
      return res.status(404).json({ message: "Todo niet gevonden" });
    }

    if (current.status === requestedStatus) {
      return res.json(current);
    }

    const assignedToMe = await isAssignedToUser(current, req.user);
    if (!assignedToMe) {
      return res.status(403).json({
        message: "Je kan alleen je eigen todo's afvinken of ongedaan maken.",
      });
    }

    if (requestedStatus === TODO_STATUS.AFGEROND) {
      await pool.query(
        `UPDATE todos
         SET status = ?,
             afgerond_op = COALESCE(afgerond_op, NOW()),
             afgerondDoorId = ?
         WHERE id = ? AND organisatieId = ? AND isDeleted = 0`,
        [
          TODO_STATUS.AFGEROND,
          req.user.gebruikerId,
          id,
          req.user.organisatieId,
        ],
      );
    } else {
      await pool.query(
        `UPDATE todos
         SET status = ?,
             afgerond_op = NULL,
             afgerondDoorId = NULL
         WHERE id = ? AND organisatieId = ? AND isDeleted = 0`,
        [TODO_STATUS.ACTIEF, id, req.user.organisatieId],
      );
    }

    const updated = await getTodoById(pool, id, req.user.organisatieId);
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  }
};

export const removeTodo = async (req, res) => {
  const { id } = req.params;

  try {
    const current = await getTodoById(pool, id, req.user.organisatieId);

    if (!current) {
      return res.status(404).json({ message: "Todo niet gevonden" });
    }

    if (current.status !== TODO_STATUS.AFGEROND) {
      return res
        .status(409)
        .json({ message: "Alleen afgeronde todo's kunnen gearchiveerd worden" });
    }

    await pool.query(
      `UPDATE todos
       SET isDeleted = 1
       WHERE id = ? AND organisatieId = ? AND isDeleted = 0`,
      [id, req.user.organisatieId],
    );

    res.json({ message: "Todo gearchiveerd", id: Number(id) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database delete error" });
  }
};
