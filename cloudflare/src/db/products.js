const PRODUCT_COLUMNS = [
  "id", "nome", "sku", "codigo_barras", "descricao", "categoria_id",
  "marca_id", "fabricante_id", "ativo", "desativado_por_usuario_id",
  "desativado_em", "motivo_desativacao", "criado_em", "atualizado_em"
].join(", ");

const ORDER_COLUMNS = new Set(["id", "sku", "nome", "criado_em", "atualizado_em"]);
const REFERENCE_FIELDS = ["categoria_id", "marca_id", "fabricante_id"];

export class ProductError extends Error {
  constructor(code, field = null) {
    super(code);
    this.name = "ProductError";
    this.code = code;
    this.field = field;
  }
}

function normalizeSku(value) {
  if (typeof value !== "string") throw new ProductError("invalid_sku", "sku");
  const sku = value.trim();
  if (sku.length < 3 || sku.length > 40 || !/^[A-Za-z0-9-]+$/.test(sku)) {
    throw new ProductError("invalid_sku", "sku");
  }
  return sku.toUpperCase();
}

function validateProduct(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ProductError("invalid_body");
  }
  const allowed = new Set([
    "nome", "sku", "codigo_barras", "descricao",
    "categoria_id", "marca_id", "fabricante_id"
  ]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new ProductError("unknown_field", key);
  }

  const nome = typeof input.nome === "string" ? input.nome.trim() : "";
  if (nome.length < 2 || nome.length > 150) throw new ProductError("invalid_nome", "nome");

  const sku = normalizeSku(input.sku);
  const codigo = input.codigo_barras == null ? null :
    (typeof input.codigo_barras === "string" ? input.codigo_barras.trim() || null : NaN);
  if (typeof codigo === "number" || (codigo !== null && codigo.length > 50)) {
    throw new ProductError("invalid_codigo_barras", "codigo_barras");
  }

  const descricao = input.descricao == null ? null : input.descricao;
  if (descricao !== null && (typeof descricao !== "string" || descricao.length > 1000)) {
    throw new ProductError("invalid_descricao", "descricao");
  }

  const values = { nome, sku, codigo_barras: codigo, descricao };
  for (const field of REFERENCE_FIELDS) {
    const value = input[field] ?? null;
    if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) {
      throw new ProductError("invalid_reference", field);
    }
    values[field] = value;
  }
  return values;
}

function asProduct(row) {
  if (!row) return null;
  return {
    ...row,
    ativo: row.ativo === 1
  };
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, character => `\\${character}`);
}

function nowIso() {
  return new Date().toISOString();
}

async function ensureReferences(db, values, changedFields = REFERENCE_FIELDS) {
  for (const field of REFERENCE_FIELDS) {
    if (!changedFields.includes(field) || values[field] === null) continue;
    const table = field.slice(0, -3) === "categoria" ? "categorias" :
      field.slice(0, -3) === "marca" ? "marcas" : "fabricantes";
    const row = await db.prepare(`SELECT ativo FROM ${table} WHERE id = ?1`)
      .bind(values[field]).first();
    if (!row) throw new ProductError("invalid_reference", field);
    if (row.ativo !== 1) throw new ProductError("inactive_reference", field);
  }
}

export async function createProduct(db, input, userId) {
  const values = validateProduct(input);
  await ensureReferences(db, values);
  const stamp = nowIso();
  const statements = [
    db.prepare(`
      INSERT INTO produtos
        (nome, sku, codigo_barras, descricao, categoria_id, marca_id, fabricante_id, criado_em, atualizado_em)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8
      WHERE (?5 IS NULL OR EXISTS (SELECT 1 FROM categorias WHERE id = ?5 AND ativo = 1))
        AND (?6 IS NULL OR EXISTS (SELECT 1 FROM marcas WHERE id = ?6 AND ativo = 1))
        AND (?7 IS NULL OR EXISTS (SELECT 1 FROM fabricantes WHERE id = ?7 AND ativo = 1))
    `).bind(
      values.nome, values.sku, values.codigo_barras, values.descricao,
      values.categoria_id, values.marca_id, values.fabricante_id, stamp
    ),
    db.prepare(`
      INSERT INTO produto_historico (produto_id, acao, usuario_id, criado_em)
      SELECT last_insert_rowid(), 'criado', ?1, ?2 WHERE changes() = 1
    `).bind(userId, stamp)
  ];
  try {
    const result = await db.batch(statements);
    if (Number(result[0]?.meta?.changes || 0) !== 1) {
      await ensureReferences(db, values);
      throw new ProductError("reference_changed_during_write");
    }
  } catch (error) {
    if (String(error?.message || "").includes("produtos.sku") ||
        String(error?.message || "").includes("uq_produtos_sku")) {
      throw new ProductError("duplicate_sku", "sku");
    }
    if (String(error?.message || "").includes("codigo_barras") ||
        String(error?.message || "").includes("uq_produtos_codigo_barras")) {
      throw new ProductError("duplicate_barcode", "codigo_barras");
    }
    throw error;
  }
  return db.prepare(`SELECT ${PRODUCT_COLUMNS} FROM produtos WHERE sku = ?1`)
    .bind(values.sku).first().then(asProduct);
}

export async function getProductById(db, productId, includeInactive = false) {
  const row = await db.prepare(`
    SELECT ${PRODUCT_COLUMNS} FROM produtos
    WHERE id = ?1 AND (?2 = 1 OR ativo = 1)
  `).bind(productId, includeInactive ? 1 : 0).first();
  return asProduct(row);
}

export async function getProductBySku(db, sku, includeInactive = false) {
  const normalized = normalizeSku(sku);
  const row = await db.prepare(`
    SELECT ${PRODUCT_COLUMNS} FROM produtos
    WHERE sku = ?1 AND (?2 = 1 OR ativo = 1)
  `).bind(normalized, includeInactive ? 1 : 0).first();
  return asProduct(row);
}

export async function getProductByBarcode(db, barcode, includeInactive = false) {
  if (typeof barcode !== "string" || !barcode.trim()) {
    throw new ProductError("invalid_codigo_barras", "codigo_barras");
  }
  const row = await db.prepare(`
    SELECT ${PRODUCT_COLUMNS} FROM produtos
    WHERE codigo_barras = ?1 AND (?2 = 1 OR ativo = 1)
    ORDER BY id ASC LIMIT 1
  `).bind(barcode.trim(), includeInactive ? 1 : 0).first();
  return asProduct(row);
}

export async function listProducts(db, filters = {}) {
  const conditions = [];
  const values = [];
  const add = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace("?", `?${values.length}`));
  };

  if (!filters.incluir_inativos) conditions.push("ativo = 1");
  if (filters.sku) add("sku = ?", normalizeSku(filters.sku));
  if (filters.codigo_barras) add("codigo_barras = ?", String(filters.codigo_barras).trim());
  if (filters.nome) {
    const pattern = `%${escapeLike(String(filters.nome).trim())}%`;
    if (new TextEncoder().encode(pattern).length > 50) throw new ProductError("search_too_long");
    add("nome LIKE ? ESCAPE '\\\\'", pattern);
  }
  for (const field of REFERENCE_FIELDS) {
    if (filters[field] !== undefined && filters[field] !== null) {
      if (!Number.isSafeInteger(filters[field]) || filters[field] <= 0) {
        throw new ProductError("invalid_reference", field);
      }
      add(`${field} = ?`, filters[field]);
    }
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const order = ORDER_COLUMNS.has(filters.ordenar_por) ? filters.ordenar_por : "id";
  const direction = filters.direcao === "desc" ? "DESC" : "ASC";
  const limit = Number.isSafeInteger(filters.limit) ? Math.min(100, Math.max(1, filters.limit)) : 20;
  const offset = Number.isSafeInteger(filters.offset) ? Math.max(0, filters.offset) : 0;

  const [items, total] = await Promise.all([
    db.prepare(`SELECT ${PRODUCT_COLUMNS} FROM produtos ${where} ORDER BY ${order} ${direction}, id ASC LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`)
      .bind(...values, limit, offset).all(),
    db.prepare(`SELECT COUNT(*) AS total FROM produtos ${where}`).bind(...values).first()
  ]);

  return {
    itens: (items.results || []).map(asProduct),
    total: total.total,
    limit,
    offset
  };
}

export async function updateProduct(db, productId, input, userId) {
  const values = validateProduct(input);
  const current = await getProductById(db, productId, true);
  if (!current) return null;
  const changed = REFERENCE_FIELDS.filter(field => values[field] !== current[field]);
  await ensureReferences(db, values, changed);
  const stamp = nowIso();

  try {
    const result = await db.batch([
      db.prepare(`
        UPDATE produtos SET
          nome = ?1, sku = ?2, codigo_barras = ?3, descricao = ?4,
          categoria_id = ?5, marca_id = ?6, fabricante_id = ?7, atualizado_em = ?8
        WHERE id = ?9
          AND (?5 IS NULL OR ?5 = categoria_id OR EXISTS (SELECT 1 FROM categorias WHERE id = ?5 AND ativo = 1))
          AND (?6 IS NULL OR ?6 = marca_id OR EXISTS (SELECT 1 FROM marcas WHERE id = ?6 AND ativo = 1))
          AND (?7 IS NULL OR ?7 = fabricante_id OR EXISTS (SELECT 1 FROM fabricantes WHERE id = ?7 AND ativo = 1))
      `).bind(
        values.nome, values.sku, values.codigo_barras, values.descricao,
        values.categoria_id, values.marca_id, values.fabricante_id, stamp, productId
      ),
      db.prepare(`
        INSERT INTO produto_historico (produto_id, acao, usuario_id, criado_em)
        SELECT ?1, 'atualizado', ?2, ?3 WHERE changes() = 1
      `).bind(productId, userId, stamp)
    ]);
    if (Number(result[0]?.meta?.changes || 0) !== 1) {
      const stillExists = await getProductById(db, productId, true);
      if (!stillExists) return null;
      await ensureReferences(db, values, changed);
      throw new ProductError("reference_changed_during_write");
    }
  } catch (error) {
    if (String(error?.message || "").includes("produtos.sku") ||
        String(error?.message || "").includes("uq_produtos_sku")) {
      throw new ProductError("duplicate_sku", "sku");
    }
    if (String(error?.message || "").includes("codigo_barras") ||
        String(error?.message || "").includes("uq_produtos_codigo_barras")) {
      throw new ProductError("duplicate_barcode", "codigo_barras");
    }
    throw error;
  }
  return getProductById(db, productId, true);
}

export async function deactivateProduct(db, productId, reason, userId) {
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.trim().length > 500) {
    throw new ProductError("invalid_reason", "motivo");
  }
  const stamp = nowIso();
  const result = await db.batch([
    db.prepare(`
      UPDATE produtos SET ativo = 0, desativado_por_usuario_id = ?1,
        desativado_em = ?2, motivo_desativacao = ?3, atualizado_em = ?2
      WHERE id = ?4 AND ativo = 1
        AND NOT EXISTS (SELECT 1 FROM estoques WHERE produto_id = ?4 AND saldo > 0)
    `).bind(userId, stamp, reason.trim(), productId),
    db.prepare(`
      INSERT INTO produto_historico (produto_id, acao, usuario_id, criado_em, observacao)
      SELECT ?1, 'desativado', ?2, ?3, ?4 WHERE changes() = 1
    `).bind(productId, userId, stamp, reason.trim()),
    db.prepare(`
      UPDATE compatibilidades SET ativo = 0, desativado_por_usuario_id = ?1,
        desativado_em = ?2, motivo_desativacao = 'produto desativado'
      WHERE produto_id = ?3 AND ativo = 1 AND changes() = 1
    `).bind(userId, stamp, productId),
    db.prepare(`
      INSERT INTO compatibilidade_historico
        (compatibilidade_id, acao, usuario_id, criado_em, observacao)
      SELECT id, 'desativada', ?1, ?2, 'produto desativado'
      FROM compatibilidades
      WHERE produto_id = ?3 AND ativo = 0
        AND desativado_por_usuario_id = ?1
        AND desativado_em = ?2
        AND motivo_desativacao = 'produto desativado'
        AND changes() > 0
    `).bind(userId, stamp, productId)
  ]);

  if (Number(result[0]?.meta?.changes || 0) === 1) return getProductById(db, productId, true);
  const current = await getProductById(db, productId, true);
  if (!current) return null;
  if (!current.ativo) throw new ProductError("already_inactive");
  const stock = await db.prepare("SELECT saldo FROM estoques WHERE produto_id = ?1").bind(productId).first();
  if (stock && stock.saldo > 0) throw new ProductError("stock_not_empty");
  return null;
}

export async function reactivateProduct(db, productId, userId) {
  const stamp = nowIso();
  const result = await db.batch([
    db.prepare(`
      UPDATE produtos SET ativo = 1, desativado_por_usuario_id = NULL,
        desativado_em = NULL, motivo_desativacao = NULL, atualizado_em = ?1
      WHERE id = ?2 AND ativo = 0
    `).bind(stamp, productId),
    db.prepare(`
      INSERT INTO produto_historico (produto_id, acao, usuario_id, criado_em)
      SELECT ?1, 'reativado', ?2, ?3 WHERE changes() = 1
    `).bind(productId, userId, stamp)
  ]);
  if (Number(result[0]?.meta?.changes || 0) === 1) {
    return getProductById(db, productId, true);
  }
  const current = await getProductById(db, productId, true);
  if (!current) return null;
  throw new ProductError("already_active");
}

export async function productHistory(db, productId) {
  const result = await db.prepare(`
    SELECT id, produto_id, acao, usuario_id, criado_em, observacao
    FROM produto_historico WHERE produto_id = ?1 ORDER BY id ASC
  `).bind(productId).all();
  return result.results || [];
}
