const TABLES = Object.freeze({
  categorias: { table: "categorias", timestamps: false, productColumn: "categoria_id" },
  marcas: { table: "marcas", timestamps: false, productColumn: "marca_id" },
  fabricantes: { table: "fabricantes", timestamps: false, productColumn: "fabricante_id" },
  fornecedores: { table: "fornecedores", timestamps: true, productColumn: null }
});
const BASE_FIELDS = ["id", "nome", "ativo", "desativado_por_usuario_id", "desativado_em", "motivo_desativacao"];
const TIMESTAMP_FIELDS = ["criado_em", "atualizado_em"];

export class ReferenceError extends Error {
  constructor(code) {
    super(code);
    this.name = "ReferenceError";
    this.code = code;
  }
}

function entityConfig(entity) {
  const config = TABLES[entity];
  if (!config) throw new ReferenceError("invalid_entity");
  return config;
}
function nowIso() { return new Date().toISOString(); }
function shape(row, config) {
  if (!row) return null;
  const result = { ...row, ativo: row.ativo === 1 };
  if (!config.timestamps) {
    delete result.criado_em;
    delete result.atualizado_em;
  }
  return result;
}
function validateName(name) {
  if (typeof name !== "string") throw new ReferenceError("invalid_name");
  const value = name.trim();
  if (value.length < 2 || value.length > 120) throw new ReferenceError("invalid_name");
  return value;
}
function mapConflict(error) {
  const message = String(error?.message || "");
  if (/UNIQUE constraint failed|unique constraint/i.test(message)) {
    throw new ReferenceError("duplicate_name");
  }
  throw error;
}
async function recordHistory(db, entity, id, action, userId, observation = null, stamp = nowIso()) {
  await db.prepare(`
    INSERT INTO referencia_historico(entidade, registro_id, acao, usuario_id, criado_em, observacao)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6)
  `).bind(entity, id, action, userId, stamp, observation).run();
}
export async function listReferences(db, entity, { nome = null, incluir_inativos = false, limit = 20, offset = 0 } = {}) {
  const config = entityConfig(entity);
  const fields = [...BASE_FIELDS, ...(config.timestamps ? TIMESTAMP_FIELDS : [])].join(", ");
  const conditions = [];
  const values = [];
  if (!incluir_inativos) conditions.push("ativo = 1");
  if (typeof nome === "string" && nome.trim()) {
    const pattern = `%${nome.trim().replace(/[\\\\%_]/g, c => `\\\\${c}`)}%`;
    if (new TextEncoder().encode(pattern).length > 50) throw new ReferenceError("search_too_long");
    conditions.push("nome LIKE ? ESCAPE '\\\\'");
    values.push(pattern);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const safeLimit = Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 20;
  const safeOffset = Number.isSafeInteger(offset) ? Math.max(0, offset) : 0;
  const [items, total] = await Promise.all([
    db.prepare(`SELECT ${fields} FROM ${config.table} ${where} ORDER BY id ASC LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`)
      .bind(...values, safeLimit, safeOffset).all(),
    db.prepare(`SELECT COUNT(*) AS total FROM ${config.table} ${where}`).bind(...values).first()
  ]);
  return {
    itens: (items.results || []).map(row => shape(row, config)),
    total: total.total,
    limit: safeLimit,
    offset: safeOffset
  };
}
export async function getReference(db, entity, id) {
  const config = entityConfig(entity);
  const fields = [...BASE_FIELDS, ...(config.timestamps ? TIMESTAMP_FIELDS : [])].join(", ");
  return shape(await db.prepare(`SELECT ${fields} FROM ${config.table} WHERE id = ?1`).bind(id).first(), config);
}
export async function createReference(db, entity, name, userId) {
  const config = entityConfig(entity);
  const normalized = validateName(name);
  const stamp = nowIso();
  try {
    const result = await db.batch([
      db.prepare(config.timestamps
        ? `INSERT INTO ${config.table}(nome, criado_em, atualizado_em) VALUES (?1, ?2, ?2)`
        : `INSERT INTO ${config.table}(nome) VALUES (?1)`
      ).bind(...(config.timestamps ? [normalized, stamp] : [normalized])),
      db.prepare(`
        INSERT INTO referencia_historico(entidade, registro_id, acao, usuario_id, criado_em)
        SELECT ?1, last_insert_rowid(), 'criado', ?2, ?3 WHERE changes() = 1
      `).bind(entity, userId, stamp)
    ]);
    if (Number(result[0]?.meta?.changes || 0) !== 1) throw new ReferenceError("create_failed");
  } catch (error) { mapConflict(error); }
  const row = await db.prepare(`SELECT id FROM ${config.table} WHERE nome = ?1`).bind(normalized).first();
  return getReference(db, entity, row.id);
}
export async function updateReference(db, entity, id, name, userId) {
  const config = entityConfig(entity);
  const normalized = validateName(name);
  const stamp = nowIso();
  try {
    const result = await db.batch([
      db.prepare(config.timestamps
        ? `UPDATE ${config.table} SET nome = ?1, atualizado_em = ?2 WHERE id = ?3 AND ativo = 1`
        : `UPDATE ${config.table} SET nome = ?1 WHERE id = ?2 AND ativo = 1`
      ).bind(...(config.timestamps ? [normalized, stamp, id] : [normalized, id])),
      db.prepare(`
        INSERT INTO referencia_historico(entidade, registro_id, acao, usuario_id, criado_em)
        SELECT ?1, ?2, 'atualizado', ?3, ?4 WHERE changes() = 1
      `).bind(entity, id, userId, stamp)
    ]);
    if (Number(result[0]?.meta?.changes || 0) !== 1) {
      const current = await getReference(db, entity, id);
      if (!current) return null;
      if (!current.ativo) throw new ReferenceError("inactive_reference");
      return null;
    }
  } catch (error) { mapConflict(error); }
  return getReference(db, entity, id);
}
export async function deactivateReference(db, entity, id, reason, userId) {
  const config = entityConfig(entity);
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 500) {
    throw new ReferenceError("invalid_reason");
  }
  const stamp = nowIso();
  const noActiveProducts = config.productColumn
    ? `AND NOT EXISTS (SELECT 1 FROM produtos WHERE ${config.productColumn} = ?4 AND ativo = 1)`
    : "";
  const result = await db.batch([
    db.prepare(`
      UPDATE ${config.table} SET ativo = 0, desativado_por_usuario_id = ?1,
        desativado_em = ?2, motivo_desativacao = ?3
        ${config.timestamps ? ", atualizado_em = ?2" : ""}
      WHERE id = ?4 AND ativo = 1 ${noActiveProducts}
    `).bind(userId, stamp, reason.trim(), id),
    db.prepare(`
      INSERT INTO referencia_historico(entidade, registro_id, acao, usuario_id, criado_em, observacao)
      SELECT ?1, ?2, 'desativado', ?3, ?4, ?5 WHERE changes() = 1
    `).bind(entity, id, userId, stamp, reason.trim())
  ]);
  if (Number(result[0]?.meta?.changes || 0) === 1) return getReference(db, entity, id);
  const current = await getReference(db, entity, id);
  if (!current) return null;
  if (!current.ativo) throw new ReferenceError("already_inactive");
  if (config.productColumn) {
    const usage = await db.prepare(`
      SELECT 1 AS used FROM produtos
      WHERE ${config.productColumn} = ?1 AND ativo = 1 LIMIT 1
    `).bind(id).first();
    if (usage) throw new ReferenceError("reference_in_use");
  }
  return null;
}
export async function reactivateReference(db, entity, id, userId) {
  const config = entityConfig(entity);
  const stamp = nowIso();
  try {
    const result = await db.batch([
      db.prepare(`
        UPDATE ${config.table} SET ativo = 1, desativado_por_usuario_id = NULL,
          desativado_em = NULL, motivo_desativacao = NULL
          ${config.timestamps ? ", atualizado_em = ?1" : ""}
        WHERE id = ?${config.timestamps ? 2 : 1} AND ativo = 0
      `).bind(...(config.timestamps ? [stamp, id] : [id])),
      db.prepare(`
        INSERT INTO referencia_historico(entidade, registro_id, acao, usuario_id, criado_em)
        SELECT ?1, ?2, 'reativado', ?3, ?4 WHERE changes() = 1
      `).bind(entity, id, userId, stamp)
    ]);
    if (Number(result[0]?.meta?.changes || 0) !== 1) {
      const current = await getReference(db, entity, id);
      if (!current) return null;
      throw new ReferenceError("already_active");
    }
  } catch (error) { mapConflict(error); }
  return getReference(db, entity, id);
}
export async function referenceHistory(db, entity, id) {
  entityConfig(entity);
  const result = await db.prepare(`
    SELECT id, entidade, registro_id, acao, usuario_id, criado_em, observacao
    FROM referencia_historico WHERE entidade = ?1 AND registro_id = ?2 ORDER BY id ASC
  `).bind(entity, id).all();
  return result.results || [];
}
