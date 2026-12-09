const MAX = 2147483647;
const encoder = new TextEncoder();
export class StockError extends Error {
  constructor(code) { super(code); this.name = "StockError"; this.code = code; }
}
function normalizeReason(value) {
  if (typeof value !== "string") throw new StockError("invalid_reason");
  const reason = value.trim().split(/\s+/u).join(" ");
  if (reason.length < 3 || reason.length > 500) throw new StockError("invalid_reason");
  return reason;
}
function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StockError("invalid_body");
  const allowed = new Set(["produto_id","tipo","quantidade","motivo","chave_operacao","usuario_id","movimentacao_origem_id"]);
  if (Object.keys(input).some(key => !allowed.has(key))) throw new StockError("invalid_body");
  if (!Number.isSafeInteger(input.produto_id) || input.produto_id <= 0) throw new StockError("invalid_product");
  if (!Number.isSafeInteger(input.usuario_id) || input.usuario_id <= 0) throw new StockError("invalid_user");
  if (!["entrada","saida","ajuste","inventario"].includes(input.tipo)) throw new StockError("invalid_type");
  if (!Number.isSafeInteger(input.quantidade) || input.quantidade < 0 || input.quantidade > MAX ||
      (["entrada","saida"].includes(input.tipo) && input.quantidade === 0)) {
    throw new StockError("invalid_quantity");
  }
  if (typeof input.chave_operacao !== "string") throw new StockError("invalid_key");
  const key = input.chave_operacao.trim();
  if (key.length < 8 || key.length > 80) throw new StockError("invalid_key");
  const origin = input.movimentacao_origem_id ?? null;
  if (origin !== null && (!Number.isSafeInteger(origin) || origin <= 0)) throw new StockError("invalid_origin");
  return {
    produto_id: input.produto_id,
    tipo: input.tipo,
    quantidade: input.quantidade,
    motivo: normalizeReason(input.motivo),
    chave_operacao: key,
    usuario_id: input.usuario_id,
    movimentacao_origem_id: origin
  };
}
function toHex(bytes) { return [...bytes].map(value => value.toString(16).padStart(2,"0")).join(""); }
async function dataHash(data) {
  // Mesma ordenação de chaves e serialização compacta do json.dumps(sort_keys=True).
  const canonical = {
    movimentacao_origem_id: data.movimentacao_origem_id,
    motivo: data.motivo,
    produto_id: data.produto_id,
    quantidade: data.quantidade,
    tipo: data.tipo,
    usuario_id: data.usuario_id
  };
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(canonical)));
  return toHex(new Uint8Array(digest));
}
const MOVEMENT_FIELDS = "id, produto_id, tipo, quantidade, saldo_anterior, saldo_posterior, motivo, usuario_id, criado_em, chave_operacao, movimentacao_origem_id";
async function movementByKey(db, key) {
  return db.prepare(`SELECT ${MOVEMENT_FIELDS}, dados_hash FROM movimentacoes_estoque WHERE chave_operacao = ?1`).bind(key).first();
}
function publicMovement(row) {
  if (!row) return null;
  const { dados_hash, ...result } = row;
  return result;
}
export async function getStockBalance(db, productId) {
  const product = await db.prepare("SELECT id FROM produtos WHERE id = ?1").bind(productId).first();
  if (!product) return null;
  const stock = await db.prepare("SELECT produto_id, saldo, atualizado_em FROM estoques WHERE produto_id = ?1").bind(productId).first();
  return stock || { produto_id: productId, saldo: 0, atualizado_em: null };
}
export async function registerMovement(db, input) {
  const data = validate(input);
  const hash = await dataHash(data);
  const existing = await movementByKey(db, data.chave_operacao);
  if (existing) {
    if (existing.produto_id === data.produto_id && existing.dados_hash === hash) {
      return { movimentacao: publicMovement(existing), replay: true };
    }
    throw new StockError("key_reused");
  }
  const product = await db.prepare("SELECT id, ativo FROM produtos WHERE id = ?1").bind(data.produto_id).first();
  if (!product) throw new StockError("product_not_found");
  if (product.ativo !== 1) throw new StockError("product_inactive");
  if (data.tipo === "inventario") {
    const count = await db.prepare("SELECT COUNT(*) AS total FROM movimentacoes_estoque WHERE produto_id = ?1")
      .bind(data.produto_id).first();
    if (count.total > 0) throw new StockError("inventory_not_initial");
  }
  if (data.movimentacao_origem_id !== null) {
    const origin = await db.prepare("SELECT id FROM movimentacoes_estoque WHERE id = ?1 AND produto_id = ?2")
      .bind(data.movimentacao_origem_id, data.produto_id).first();
    if (!origin) throw new StockError("invalid_origin");
  }
  const stamp = new Date().toISOString();
  let results;
  try {
    results = await db.batch([
      db.prepare(`
        INSERT INTO estoques(produto_id, saldo, atualizado_em)
        SELECT p.id, 0, ?1 FROM produtos p
        WHERE p.id = ?2 AND p.ativo = 1
          AND (?3 <> 'inventario' OR NOT EXISTS (
            SELECT 1 FROM movimentacoes_estoque m WHERE m.produto_id = p.id
          ))
          AND (?4 IS NULL OR EXISTS (
            SELECT 1 FROM movimentacoes_estoque o
            WHERE o.id = ?4 AND o.produto_id = p.id
          ))
          AND (CASE WHEN ?3 = 'entrada'
                    THEN COALESCE((SELECT saldo FROM estoques WHERE produto_id = p.id),0) + ?5
                    WHEN ?3 = 'saida'
                    THEN COALESCE((SELECT saldo FROM estoques WHERE produto_id = p.id),0) - ?5
                    ELSE ?5 END) BETWEEN 0 AND 2147483647
        ON CONFLICT(produto_id) DO NOTHING
      `).bind(stamp, data.produto_id, data.tipo, data.movimentacao_origem_id, data.quantidade),
      db.prepare(`
        INSERT INTO movimentacoes_estoque
          (produto_id, tipo, quantidade, saldo_anterior, saldo_posterior, motivo,
           usuario_id, criado_em, chave_operacao, dados_hash, movimentacao_origem_id)
        SELECT p.id, ?1, ?2, e.saldo,
          CASE WHEN ?1 = 'entrada' THEN e.saldo + ?2
               WHEN ?1 = 'saida' THEN e.saldo - ?2
               ELSE ?2 END,
          ?3, ?4, ?5, ?6, ?7, ?8
        FROM produtos p JOIN estoques e ON e.produto_id = p.id
        WHERE p.id = ?9 AND p.ativo = 1
          AND (?1 <> 'inventario' OR NOT EXISTS (
            SELECT 1 FROM movimentacoes_estoque m WHERE m.produto_id = p.id
          ))
          AND (?8 IS NULL OR EXISTS (
            SELECT 1 FROM movimentacoes_estoque o
            WHERE o.id = ?8 AND o.produto_id = p.id
          ))
          AND (CASE WHEN ?1 = 'entrada' THEN e.saldo + ?2
                    WHEN ?1 = 'saida' THEN e.saldo - ?2
                    ELSE ?2 END) BETWEEN 0 AND ?10
      `).bind(
        data.tipo, data.quantidade, data.motivo, data.usuario_id, stamp,
        data.chave_operacao, hash, data.movimentacao_origem_id,
        data.produto_id, MAX
      )
    ]);
  } catch (error) {
    const raced = await movementByKey(db, data.chave_operacao);
    if (raced) {
      if (raced.produto_id === data.produto_id && raced.dados_hash === hash) {
        return { movimentacao: publicMovement(raced), replay: true };
      }
      throw new StockError("key_reused");
    }
    throw error;
  }
  if (Number(results[1]?.meta?.changes || 0) !== 1) {
    const currentProduct = await db.prepare("SELECT ativo FROM produtos WHERE id = ?1").bind(data.produto_id).first();
    if (!currentProduct) throw new StockError("product_not_found");
    if (currentProduct.ativo !== 1) throw new StockError("product_inactive");
    if (data.tipo === "inventario") {
      const count = await db.prepare("SELECT COUNT(*) AS total FROM movimentacoes_estoque WHERE produto_id = ?1")
        .bind(data.produto_id).first();
      if (count.total > 0) throw new StockError("inventory_not_initial");
    }
    if (data.movimentacao_origem_id !== null) throw new StockError("invalid_origin");
    const balance = await getStockBalance(db, data.produto_id);
    const next = data.tipo === "entrada" ? balance.saldo + data.quantidade :
      data.tipo === "saida" ? balance.saldo - data.quantidade : data.quantidade;
    if (next < 0) throw new StockError("insufficient_stock");
    if (next > MAX) throw new StockError("stock_overflow");
    throw new StockError("movement_conflict");
  }
  const movement = await movementByKey(db, data.chave_operacao);
  if (!movement) throw new StockError("movement_conflict");
  return { movimentacao: publicMovement(movement), replay: false };
}
export async function listMovements(db, filters = {}) {
  const conditions = [];
  const values = [];
  const add = (sql, value) => { values.push(value); conditions.push(sql.replace("?", `?${values.length}`)); };
  if (filters.produto_id != null) add("produto_id = ?", filters.produto_id);
  if (filters.tipo) add("tipo = ?", filters.tipo);
  if (filters.usuario_id != null) add("usuario_id = ?", filters.usuario_id);
  if (filters.criado_de) add("criado_em >= ?", filters.criado_de);
  if (filters.criado_ate) add("criado_em <= ?", filters.criado_ate);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Number.isSafeInteger(filters.limit) ? Math.min(100, Math.max(1, filters.limit)) : 20;
  const offset = Number.isSafeInteger(filters.offset) ? Math.max(0, filters.offset) : 0;
  const [items,total] = await Promise.all([
    db.prepare(`SELECT ${MOVEMENT_FIELDS} FROM movimentacoes_estoque ${where} ORDER BY id ASC LIMIT ?${values.length+1} OFFSET ?${values.length+2}`)
      .bind(...values,limit,offset).all(),
    db.prepare(`SELECT COUNT(*) AS total FROM movimentacoes_estoque ${where}`).bind(...values).first()
  ]);
  return { itens: items.results || [], total: total.total, limit, offset };
}
export async function stockSummary(db) {
  const [active, positive, sum, recent] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS total FROM produtos WHERE ativo = 1").first(),
    db.prepare("SELECT COUNT(*) AS total FROM estoques WHERE saldo > 0").first(),
    db.prepare("SELECT COALESCE(SUM(saldo),0) AS total FROM estoques").first(),
    db.prepare(`SELECT ${MOVEMENT_FIELDS} FROM movimentacoes_estoque ORDER BY id DESC LIMIT 5`).all()
  ]);
  return {
    produtos_ativos: active.total,
    produtos_com_saldo: positive.total,
    saldo_total: sum.total,
    movimentacoes_recentes: recent.results || []
  };
}
export async function stockReconciliation(db, productId) {
  const product = await db.prepare("SELECT id FROM produtos WHERE id = ?1").bind(productId).first();
  if (!product) return null;
  const [balance, movements] = await Promise.all([
    getStockBalance(db, productId),
    db.prepare(`SELECT ${MOVEMENT_FIELDS} FROM movimentacoes_estoque WHERE produto_id = ?1 ORDER BY id ASC`).bind(productId).all()
  ]);
  let reconstructed = 0;
  const discrepancies = [];
  let previous = 0;
  for (const item of movements.results || []) {
    if (item.saldo_anterior !== previous) discrepancies.push(
      `Movimentação ${item.id} inicia com saldo ${item.saldo_anterior}, esperado ${previous}.`
    );
    previous = item.saldo_posterior;
    if (item.tipo === "entrada") reconstructed += item.quantidade;
    else if (item.tipo === "saida") reconstructed -= item.quantidade;
    else reconstructed += item.saldo_posterior - item.saldo_anterior;
  }
  if (balance.saldo !== reconstructed) discrepancies.push(
    `Saldo atual ${balance.saldo} difere do reconstruído ${reconstructed}.`
  );
  return {
    produto_id: productId,
    saldo_atual: balance.saldo,
    saldo_reconstruido: reconstructed,
    cadeia_consistente: !discrepancies.some(item => item.startsWith("Movimentação")),
    consistente: discrepancies.length === 0,
    total_movimentacoes: (movements.results || []).length,
    divergencias: discrepancies
  };
}
