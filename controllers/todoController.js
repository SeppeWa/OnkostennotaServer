import pool from "../config/db.js";

export const getTodoGebruikers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT gebruikerId, naam, email, role
       FROM gebruikers
       WHERE organisatieId = ? AND isDeleted = 0
       ORDER BY naam ASC`,
      [req.user.organisatieId],
    );

    res.json(rows);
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
       LEFT JOIN gebruikers g ON g.gebruikerId = btg.gebruikerId AND g.isDeleted = 0
       WHERE bt.organisatieId = ? AND bt.isDeleted = 0
       GROUP BY bt.id, bt.naam
       ORDER BY bt.naam ASC`,
      [req.user.organisatieId],
    );

    const normalizedRows = rows.map((row) => {
      let leden = [];

      try {
        const parsed =
          typeof row.leden === "string" ? JSON.parse(row.leden) : row.leden;
        leden = Array.isArray(parsed)
          ? parsed.filter((item) => item && item.gebruikerId)
          : [];
      } catch (err) {
        leden = [];
      }

      return {
        ...row,
        leden,
      };
    });

    res.json(normalizedRows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addBestuurstaak = async (req, res) => {
  const { naam, gebruikerIds = [] } = req.body;
  const normalizedNaam = (naam ?? "").toString().trim();
  const normalizedGebruikerIds = Array.from(
    new Set(
      (Array.isArray(gebruikerIds) ? gebruikerIds : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );

  if (!normalizedNaam) {
    return res.status(400).json({ message: "Naam is verplicht" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    if (normalizedGebruikerIds.length > 0) {
      const placeholders = normalizedGebruikerIds.map(() => "?").join(", ");
      const [gebruikers] = await connection.query(
        `SELECT gebruikerId
         FROM gebruikers
         WHERE gebruikerId IN (${placeholders})
           AND organisatieId = ?
           AND isDeleted = 0`,
        [...normalizedGebruikerIds, req.user.organisatieId],
      );

      if (gebruikers.length !== normalizedGebruikerIds.length) {
        await connection.rollback();
        return res
          .status(400)
          .json({ message: "Een of meer gebruikers zijn ongeldig" });
      }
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

    const [createdRows] = await connection.query(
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
       LEFT JOIN gebruikers g ON g.gebruikerId = btg.gebruikerId AND g.isDeleted = 0
       WHERE bt.id = ?
       GROUP BY bt.id, bt.naam`,
      [result.insertId],
    );

    await connection.commit();

    const created = createdRows[0];
    let leden = [];

    try {
      const parsed =
        typeof created.leden === "string" ? JSON.parse(created.leden) : created.leden;
      leden = Array.isArray(parsed)
        ? parsed.filter((item) => item && item.gebruikerId)
        : [];
    } catch (err) {
      leden = [];
    }

    res.status(201).json({
      id: created.id,
      naam: created.naam,
      leden,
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
  const { gebruikerIds = [] } = req.body;
  const normalizedGebruikerIds = Array.from(
    new Set(
      (Array.isArray(gebruikerIds) ? gebruikerIds : [])
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0),
    ),
  );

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

    if (normalizedGebruikerIds.length > 0) {
      const placeholders = normalizedGebruikerIds.map(() => "?").join(", ");
      const [gebruikers] = await connection.query(
        `SELECT gebruikerId
         FROM gebruikers
         WHERE gebruikerId IN (${placeholders})
           AND organisatieId = ?
           AND isDeleted = 0`,
        [...normalizedGebruikerIds, req.user.organisatieId],
      );

      if (gebruikers.length !== normalizedGebruikerIds.length) {
        await connection.rollback();
        return res
          .status(400)
          .json({ message: "Een of meer gebruikers zijn ongeldig" });
      }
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

    const [updatedRows] = await connection.query(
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
       LEFT JOIN gebruikers g ON g.gebruikerId = btg.gebruikerId AND g.isDeleted = 0
       WHERE bt.id = ?
       GROUP BY bt.id, bt.naam`,
      [id],
    );

    await connection.commit();

    const updated = updatedRows[0];
    let leden = [];

    try {
      const parsed =
        typeof updated.leden === "string" ? JSON.parse(updated.leden) : updated.leden;
      leden = Array.isArray(parsed)
        ? parsed.filter((item) => item && item.gebruikerId)
        : [];
    } catch (err) {
      leden = [];
    }

    res.json({
      id: updated.id,
      naam: updated.naam,
      leden,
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

export const getAllTodosActive = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `
      SELECT
        t.id,
        t.omschrijving,
        t.status,
        t.aangemaakt_op,
        t.deadline_tekst,
        t.isDeleted,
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
          JOIN gebruikers g ON g.gebruikerId = tg.gebruikerId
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
          JOIN bestuurstaken bt ON bt.id = tbt.bestuurstaakId
          WHERE tbt.todoId = t.id
        ) AS assignedBestuurstaken
      FROM todos t
      WHERE t.isDeleted = 0
      ORDER BY t.aangemaakt_op DESC, t.id DESC
    `,
    );

    const normalizedRows = rows.map((row) => {
      let assignedGebruikers = [];
      let assignedBestuurstaken = [];

      try {
        const parsed =
          typeof row.assignedGebruikers === "string"
            ? JSON.parse(row.assignedGebruikers)
            : row.assignedGebruikers;

        assignedGebruikers = Array.isArray(parsed)
          ? parsed.filter((item) => item && item.gebruikerId)
          : [];
      } catch (err) {
        assignedGebruikers = [];
      }

      try {
        const parsed =
          typeof row.assignedBestuurstaken === "string"
            ? JSON.parse(row.assignedBestuurstaken)
            : row.assignedBestuurstaken;

        assignedBestuurstaken = Array.isArray(parsed)
          ? parsed.filter((item) => item && item.id)
          : [];
      } catch (err) {
        assignedBestuurstaken = [];
      }

      return {
        ...row,
        assignedGebruikers,
        assignedBestuurstaken,
        gebruikerIds: assignedGebruikers.map((item) => item.gebruikerId),
        bestuurstaakIds: assignedBestuurstaken.map((item) => item.id),
      };
    });

    res.json(normalizedRows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
};

export const addTodo = async (req, res) => {
  const {
    omschrijving,
    deadline_tekst = null,
    gebruikerIds = [],
    bestuurstaakIds = [],
  } = req.body;
  const status = "ACTIEF";
  const datum = new Date().toISOString().split("T")[0];
  const isDeleted = 0;
  const normalizedGebruikerIds = Array.from(
    new Set(
      (Array.isArray(gebruikerIds) ? gebruikerIds : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );
  const normalizedBestuurstaakIds = Array.from(
    new Set(
      (Array.isArray(bestuurstaakIds) ? bestuurstaakIds : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );

  if (!omschrijving) {
    return res.status(400).json({ error: "Vul alle verplichte velden in." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [lastTodoRows] = await connection.query(
      `SELECT id
       FROM todos
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
    );

    const nextTodoId =
      lastTodoRows.length > 0 ? Number(lastTodoRows[0].id) + 1 : 1;

    if (normalizedGebruikerIds.length > 0) {
      const placeholders = normalizedGebruikerIds.map(() => "?").join(", ");
      const [gebruikers] = await connection.query(
        `SELECT gebruikerId, naam, email
         FROM gebruikers
         WHERE gebruikerId IN (${placeholders})
           AND organisatieId = ?
           AND isDeleted = 0`,
        [...normalizedGebruikerIds, req.user.organisatieId],
      );

      if (gebruikers.length !== normalizedGebruikerIds.length) {
        await connection.rollback();
        return res
          .status(400)
          .json({ message: "Een of meer gebruikers zijn ongeldig" });
      }
    }

    if (normalizedBestuurstaakIds.length > 0) {
      const placeholders = normalizedBestuurstaakIds.map(() => "?").join(", ");
      const [taken] = await connection.query(
        `SELECT id, naam
         FROM bestuurstaken
         WHERE id IN (${placeholders})
           AND organisatieId = ?
           AND isDeleted = 0`,
        [...normalizedBestuurstaakIds, req.user.organisatieId],
      );

      if (taken.length !== normalizedBestuurstaakIds.length) {
        await connection.rollback();
        return res
          .status(400)
          .json({ message: "Een of meer bestuurstaken zijn ongeldig" });
      }
    }

    const [result] = await connection.query(
      `INSERT INTO todos (
        id,
        omschrijving,
        status,
        aangemaakt_op,
        deadline_tekst,
        isDeleted
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [nextTodoId, omschrijving, status, datum, deadline_tekst, isDeleted],
    );

    if (normalizedGebruikerIds.length > 0) {
      const values = normalizedGebruikerIds.map((gebruikerId) => [
        nextTodoId,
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
        nextTodoId,
        bestuurstaakId,
      ]);

      await connection.query(
        `INSERT INTO todo_bestuurstaken (todoId, bestuurstaakId)
         VALUES ?`,
        [values],
      );
    }

    const [createdRows] = await connection.query(
      `SELECT g.gebruikerId, g.naam, g.email
       FROM todo_gebruikers tg
       JOIN gebruikers g ON g.gebruikerId = tg.gebruikerId
       WHERE tg.todoId = ?
       ORDER BY g.naam ASC`,
      [nextTodoId],
    );

    const [createdTaken] = await connection.query(
      `SELECT bt.id, bt.naam
       FROM todo_bestuurstaken tbt
       JOIN bestuurstaken bt ON bt.id = tbt.bestuurstaakId
       WHERE tbt.todoId = ?
       ORDER BY bt.naam ASC`,
      [nextTodoId],
    );

    await connection.commit();

    res.status(201).json({
      id: nextTodoId,
      omschrijving,
      status,
      aangemaakt_op: datum,
      deadline_tekst,
      isDeleted,
      assignedGebruikers: createdRows,
      assignedBestuurstaken: createdTaken,
      gebruikerIds: createdRows.map((item) => item.gebruikerId),
      bestuurstaakIds: createdTaken.map((item) => item.id),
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

export const updateStatusTodo = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!status) {
    return res.status(400).json({ message: "Status is verplicht" });
  }

  try {
    const [result] = await pool.query(
      `UPDATE todos
       SET status = ?
       WHERE id = ? AND isDeleted = 0`,
      [status, id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Todo niet gevonden" });
    }

    res.json({ message: "Todo status bijgewerkt" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database update error" });
  }
};

export const removeTodo = async (req, res) => {
  const { id } = req.params;

  try {
    const [result] = await pool.query(
      `UPDATE todos
       SET isDeleted = 1
       WHERE id = ? AND isDeleted = 0`,
      [id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Todo niet gevonden" });
    }

    res.json({ message: "Todo verwijderd" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database delete error" });
  }
};
