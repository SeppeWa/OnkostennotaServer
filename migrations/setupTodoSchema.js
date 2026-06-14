import "../config/env.js";
import pool from "../config/db.js";

const databaseName = process.env.DB_NAME;

const FIXED_BESTUURSTAKEN = ["-9", "-12", "-16", "+16", "kassier", "fixers"];

const query = (sql, params = []) => pool.query(sql, params);

const tableExists = async (tableName) => {
  const [rows] = await query(
    `SELECT TABLE_NAME
     FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [databaseName, tableName],
  );

  return rows.length > 0;
};

const getColumns = async (tableName) => {
  const [rows] = await query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [databaseName, tableName],
  );

  return new Set(rows.map((row) => row.COLUMN_NAME));
};

const getColumnInfo = async (tableName, columnName) => {
  const [rows] = await query(
    `SELECT DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [databaseName, tableName, columnName],
  );

  return rows[0] || null;
};

const getIndexes = async (tableName) => {
  const [rows] = await query(
    `SELECT DISTINCT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [databaseName, tableName],
  );

  return new Set(rows.map((row) => row.INDEX_NAME));
};

const getForeignKeysReferencingTodos = async () => {
  const [rows] = await query(
    `SELECT
       kcu.CONSTRAINT_NAME,
       kcu.TABLE_NAME,
       kcu.COLUMN_NAME,
       kcu.REFERENCED_COLUMN_NAME,
       rc.UPDATE_RULE,
       rc.DELETE_RULE
     FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
     JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS rc
       ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
      AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
      AND rc.TABLE_NAME = kcu.TABLE_NAME
     WHERE kcu.TABLE_SCHEMA = ?
       AND kcu.REFERENCED_TABLE_NAME = 'todos'
       AND kcu.REFERENCED_COLUMN_NAME = 'id'
     ORDER BY kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION`,
    [databaseName],
  );

  const grouped = new Map();

  rows.forEach((row) => {
    const key = `${row.TABLE_NAME}.${row.CONSTRAINT_NAME}`;
    const current =
      grouped.get(key) ||
      {
        tableName: row.TABLE_NAME,
        constraintName: row.CONSTRAINT_NAME,
        columns: [],
        referencedColumns: [],
        updateRule: row.UPDATE_RULE,
        deleteRule: row.DELETE_RULE,
      };

    current.columns.push(row.COLUMN_NAME);
    current.referencedColumns.push(row.REFERENCED_COLUMN_NAME);
    grouped.set(key, current);
  });

  return [...grouped.values()];
};

const addColumnIfMissing = async (tableName, columnName, definition) => {
  const columns = await getColumns(tableName);

  if (!columns.has(columnName)) {
    await query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
};

const addIndexIfMissing = async (tableName, indexName, definition) => {
  const indexes = await getIndexes(tableName);

  if (!indexes.has(indexName)) {
    await query(`ALTER TABLE ${tableName} ADD INDEX ${indexName} ${definition}`);
  }
};

const placeholdersFor = (items) => items.map(() => "?").join(", ");

const tryQuery = async (sql) => {
  try {
    await query(sql);
  } catch (err) {
    console.warn(`Overgeslagen: ${err.message}`);
  }
};

const quoteIdentifier = (value) => `\`${String(value).replace(/`/g, "``")}\``;

const escapeSqlString = (value) => value.replace(/\\/g, "\\\\").replace(/'/g, "''");

const parseEnumValues = (columnType) => {
  const values = [];
  const regex = /'((?:''|[^'])*)'/g;
  let match = regex.exec(columnType);

  while (match) {
    values.push(match[1].replace(/''/g, "'"));
    match = regex.exec(columnType);
  }

  return values;
};

const ensureTodoIdAutoIncrement = async () => {
  const idColumn = await getColumnInfo("todos", "id");

  if (!idColumn || idColumn.EXTRA.toLowerCase().includes("auto_increment")) {
    return;
  }

  const foreignKeys = await getForeignKeysReferencingTodos();

  for (const foreignKey of foreignKeys) {
    await query(
      `ALTER TABLE ${quoteIdentifier(foreignKey.tableName)}
       DROP FOREIGN KEY ${quoteIdentifier(foreignKey.constraintName)}`,
    );
  }

  try {
    await query("ALTER TABLE todos MODIFY id INT NOT NULL AUTO_INCREMENT");
  } finally {
    for (const foreignKey of foreignKeys) {
      const columns = foreignKey.columns.map(quoteIdentifier).join(", ");
      const referencedColumns = foreignKey.referencedColumns
        .map(quoteIdentifier)
        .join(", ");

      await query(
        `ALTER TABLE ${quoteIdentifier(foreignKey.tableName)}
         ADD CONSTRAINT ${quoteIdentifier(foreignKey.constraintName)}
         FOREIGN KEY (${columns})
         REFERENCES todos (${referencedColumns})
         ON UPDATE ${foreignKey.updateRule}
         ON DELETE ${foreignKey.deleteRule}`,
      );
    }
  }
};

const ensureTables = async () => {
  await query(`
    CREATE TABLE IF NOT EXISTS bestuurstaken (
      id INT NOT NULL AUTO_INCREMENT,
      organisatieId INT NOT NULL,
      naam VARCHAR(120) NOT NULL,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      PRIMARY KEY (id),
      INDEX idx_bestuurstaken_organisatie (organisatieId, isDeleted),
      INDEX idx_bestuurstaken_naam (naam)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS bestuurstaak_gebruikers (
      bestuurstaakId INT NOT NULL,
      gebruikerId INT NOT NULL,
      PRIMARY KEY (bestuurstaakId, gebruikerId),
      INDEX idx_btg_gebruiker (gebruikerId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS todos (
      id INT NOT NULL AUTO_INCREMENT,
      organisatieId INT NOT NULL,
      omschrijving VARCHAR(255) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIEF',
      aangemaakt_op DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deadline_tekst VARCHAR(255) NULL,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      afgerond_op DATETIME NULL,
      afgerondDoorId INT NULL,
      PRIMARY KEY (id),
      INDEX idx_todos_organisatie_status (organisatieId, isDeleted, status),
      INDEX idx_todos_aangemaakt (aangemaakt_op)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS todo_gebruikers (
      todoId INT NOT NULL,
      gebruikerId INT NOT NULL,
      PRIMARY KEY (todoId, gebruikerId),
      INDEX idx_tg_gebruiker (gebruikerId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS todo_bestuurstaken (
      todoId INT NOT NULL,
      bestuurstaakId INT NOT NULL,
      PRIMARY KEY (todoId, bestuurstaakId),
      INDEX idx_tbt_bestuurstaak (bestuurstaakId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
};

const ensureExistingColumns = async () => {
  if (await tableExists("bestuurstaken")) {
    await addColumnIfMissing("bestuurstaken", "organisatieId", "INT NULL");
    await addColumnIfMissing(
      "bestuurstaken",
      "isDeleted",
      "TINYINT(1) NOT NULL DEFAULT 0",
    );
    await addIndexIfMissing(
      "bestuurstaken",
      "idx_bestuurstaken_organisatie",
      "(organisatieId, isDeleted)",
    );
  }

  if (await tableExists("todos")) {
    await addColumnIfMissing("todos", "organisatieId", "INT NULL");
    await addColumnIfMissing(
      "todos",
      "status",
      "VARCHAR(20) NOT NULL DEFAULT 'ACTIEF'",
    );
    await addColumnIfMissing(
      "todos",
      "aangemaakt_op",
      "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
    );
    await addColumnIfMissing("todos", "deadline_tekst", "VARCHAR(255) NULL");
    await addColumnIfMissing(
      "todos",
      "isDeleted",
      "TINYINT(1) NOT NULL DEFAULT 0",
    );
    await addColumnIfMissing("todos", "afgerond_op", "DATETIME NULL");
    await addColumnIfMissing("todos", "afgerondDoorId", "INT NULL");
    await addIndexIfMissing(
      "todos",
      "idx_todos_organisatie_status",
      "(organisatieId, isDeleted, status)",
    );
  }
};

const ensureHoofdleidingRole = async () => {
  if (!(await tableExists("gebruikers"))) return;

  const roleColumn = await getColumnInfo("gebruikers", "role");

  if (!roleColumn || roleColumn.DATA_TYPE !== "enum") return;
  if (roleColumn.COLUMN_TYPE.includes("'hoofdleiding'")) return;

  const roles = parseEnumValues(roleColumn.COLUMN_TYPE);
  roles.push("hoofdleiding");

  const nullable = roleColumn.IS_NULLABLE === "YES" ? "NULL" : "NOT NULL";
  const defaultClause =
    roleColumn.COLUMN_DEFAULT == null
      ? ""
      : ` DEFAULT '${escapeSqlString(roleColumn.COLUMN_DEFAULT)}'`;
  const enumDefinition = roles
    .map((role) => `'${escapeSqlString(role)}'`)
    .join(", ");

  await query(
    `ALTER TABLE gebruikers MODIFY role ENUM(${enumDefinition}) ${nullable}${defaultClause}`,
  );
};

const ensureTodoStatusColumn = async () => {
  if (!(await tableExists("todos"))) return;

  const statusColumn = await getColumnInfo("todos", "status");

  if (!statusColumn) return;

  await query(`
    UPDATE todos
    SET status = 'ACTIEF'
    WHERE status IS NULL
  `);

  if (
    statusColumn.DATA_TYPE !== "varchar" ||
    statusColumn.COLUMN_TYPE.toLowerCase() !== "varchar(20)"
  ) {
    await query(
      "ALTER TABLE todos MODIFY status VARCHAR(20) NOT NULL DEFAULT 'ACTIEF'",
    );
  }
};

const ensureFixedBestuurstaken = async () => {
  if (!(await tableExists("organisaties")) || !(await tableExists("bestuurstaken"))) {
    return;
  }

  const [organisaties] = await query("SELECT id FROM organisaties ORDER BY id ASC");

  for (const organisatie of organisaties) {
    for (const naam of FIXED_BESTUURSTAKEN) {
      await query(
        `INSERT INTO bestuurstaken (organisatieId, naam, isDeleted)
         SELECT ?, ?, 0
         WHERE NOT EXISTS (
           SELECT 1
           FROM bestuurstaken
           WHERE organisatieId = ?
             AND naam = ?
             AND isDeleted = 0
         )`,
        [organisatie.id, naam, organisatie.id, naam],
      );
    }
  }
};

const dedupeFixedBestuurstaken = async () => {
  if (!(await tableExists("bestuurstaken"))) return;

  const fixedPlaceholders = placeholdersFor(FIXED_BESTUURSTAKEN);
  const [duplicates] = await query(
    `SELECT organisatieId, naam, GROUP_CONCAT(id ORDER BY id ASC) AS ids
     FROM bestuurstaken
     WHERE isDeleted = 0
       AND naam IN (${fixedPlaceholders})
     GROUP BY organisatieId, naam
     HAVING COUNT(*) > 1`,
    FIXED_BESTUURSTAKEN,
  );

  for (const duplicate of duplicates) {
    const ids = String(duplicate.ids)
      .split(",")
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    const [canonicalId, ...duplicateIds] = ids;

    if (!canonicalId || duplicateIds.length === 0) continue;

    const duplicatePlaceholders = placeholdersFor(duplicateIds);

    await query(
      `INSERT IGNORE INTO bestuurstaak_gebruikers (bestuurstaakId, gebruikerId)
       SELECT ?, gebruikerId
       FROM bestuurstaak_gebruikers
       WHERE bestuurstaakId IN (${duplicatePlaceholders})`,
      [canonicalId, ...duplicateIds],
    );

    await query(
      `INSERT IGNORE INTO todo_bestuurstaken (todoId, bestuurstaakId)
       SELECT todoId, ?
       FROM todo_bestuurstaken
       WHERE bestuurstaakId IN (${duplicatePlaceholders})`,
      [canonicalId, ...duplicateIds],
    );

    await query(
      `DELETE FROM bestuurstaak_gebruikers
       WHERE bestuurstaakId IN (${duplicatePlaceholders})`,
      duplicateIds,
    );

    await query(
      `DELETE FROM todo_bestuurstaken
       WHERE bestuurstaakId IN (${duplicatePlaceholders})`,
      duplicateIds,
    );

    await query(
      `UPDATE bestuurstaken
       SET isDeleted = 1
       WHERE id IN (${duplicatePlaceholders})`,
      duplicateIds,
    );
  }
};

const backfillTodos = async () => {
  await query(`
    UPDATE todos t
    JOIN todo_gebruikers tg ON tg.todoId = t.id
    JOIN gebruikers g ON g.gebruikerId = tg.gebruikerId
    SET t.organisatieId = g.organisatieId
    WHERE t.organisatieId IS NULL
  `);

  await query(`
    UPDATE todos t
    JOIN todo_bestuurstaken tbt ON tbt.todoId = t.id
    JOIN bestuurstaken bt ON bt.id = tbt.bestuurstaakId
    SET t.organisatieId = bt.organisatieId
    WHERE t.organisatieId IS NULL
  `);

  await query(`
    UPDATE todos
    SET organisatieId = (SELECT id FROM organisaties ORDER BY id ASC LIMIT 1)
    WHERE organisatieId IS NULL
      AND EXISTS (SELECT 1 FROM organisaties)
  `);

  await query(`
    UPDATE todos
    SET isDeleted = 1
    WHERE UPPER(status) = 'REMOVED'
  `);

  await query(`
    UPDATE todos
    SET status = 'AFGEROND'
    WHERE UPPER(status) IN ('DONE', 'GEDAAN', 'COMPLETED', 'VOLTOOID')
  `);

  await query(`
    UPDATE todos
    SET status = 'ACTIEF'
    WHERE status IS NULL OR UPPER(status) NOT IN ('ACTIEF', 'AFGEROND')
  `);

  await query(`
    UPDATE todos
    SET isDeleted = 0
    WHERE isDeleted IS NULL
  `);

  await ensureTodoIdAutoIncrement();
  await tryQuery("ALTER TABLE todos MODIFY organisatieId INT NOT NULL");
  await tryQuery("ALTER TABLE bestuurstaken MODIFY organisatieId INT NOT NULL");
};

const run = async () => {
  await ensureTables();
  await ensureExistingColumns();
  await ensureHoofdleidingRole();
  await ensureTodoStatusColumn();
  await ensureFixedBestuurstaken();
  await dedupeFixedBestuurstaken();
  await backfillTodos();
  console.log("Todo schema is klaar.");
};

run()
  .catch((err) => {
    console.error("Todo schema migratie mislukt:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
