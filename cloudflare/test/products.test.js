import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  createProduct, getProductById, getProductBySku, getProductByBarcode,
  listProducts, updateProduct, productHistory, ProductError
} from "../src/db/products.js";

const migration = [
  "0001_identity_catalog.sql",
  "0002_vehicle_stock_compatibility.sql",
  "0007_password_change_required.sql",
].map(name => readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), "utf8")).join("\n");

function createD1TestAdapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(migration);
  return {
    prepare(sql) {
      return {
        bind(...values) {
          const statement = sqlite.prepare(sql);
          return {
            async first() { return statement.get(...values) ?? null; },
            async all() { return { results: statement.all(...values) }; },
            async run() {
              const result = statement.run(...values);
              return { meta: { changes: Number(result.changes) } };
            }
          };
        }
      };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) {
          const result = await statement.run();
          results.push({ meta: { changes: Number(result.meta?.changes ?? result.changes) } });
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() { sqlite.close(); },
    raw: sqlite
  };
}

function seedUser(db) {
  const roleId = db.raw.prepare("SELECT id FROM papeis WHERE codigo='administrador'").get().id;
  return Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)")
    .run("admin", "hash-de-teste", roleId).lastInsertRowid);
}

const product = (overrides = {}) => ({
  nome: "Pastilha de freio",
  sku: "past-001",
  codigo_barras: "789000000001",
  descricao: "Aplicação conforme catálogo do fabricante",
  categoria_id: null,
  marca_id: null,
  fabricante_id: null,
  ...overrides
});

test("cria produto, normaliza SKU e grava histórico atomicamente", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  assert.equal(created.sku, "PAST-001");
  assert.equal(created.ativo, true);
  const history = await productHistory(db, created.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].acao, "criado");
  db.close();
});

test("rejeita SKU inválido e campos extras", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  await assert.rejects(() => createProduct(db, product({ sku: "x!" }), userId),
    error => error instanceof ProductError && error.code === "invalid_sku");
  await assert.rejects(() => createProduct(db, { ...product(), admin: true }, userId),
    error => error instanceof ProductError && error.code === "unknown_field");
  db.close();
});

test("índice único de SKU e código de barras impede duplicidade", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  await createProduct(db, product(), userId);
  await assert.rejects(() => createProduct(db, product({ nome: "Outro", codigo_barras: "789000000002" }), userId),
    error => error instanceof ProductError && error.code === "duplicate_sku");
  await assert.rejects(() => createProduct(db, product({ nome: "Outro", sku: "OUT-002" }), userId),
    error => error instanceof ProductError && error.code === "duplicate_barcode");
  db.close();
});

test("busca por ID, SKU e código de barras respeita status ativo", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  assert.equal((await getProductById(db, created.id)).id, created.id);
  assert.equal((await getProductBySku(db, "past-001")).id, created.id);
  assert.equal((await getProductByBarcode(db, "789000000001")).id, created.id);
  db.close();
});

test("lista aplica filtros, paginação e ordenação permitida", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  await createProduct(db, product(), userId);
  await createProduct(db, product({ nome: "Filtro de óleo", sku: "FILT-002", codigo_barras: null }), userId);
  const result = await listProducts(db, { nome: "FILTRO", limit: 1, offset: 0, ordenar_por: "sku", direcao: "desc" });
  assert.equal(result.total, 1);
  assert.equal(result.itens.length, 1);
  assert.equal(result.itens[0].sku, "FILT-002");
  assert.equal(result.limit, 1);
  db.close();
});

test("atualiza produto e grava evento de histórico", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  const updated = await updateProduct(db, created.id, product({ nome: "Pastilha dianteira" }), userId);
  assert.equal(updated.nome, "Pastilha dianteira");
  const history = await productHistory(db, created.id);
  assert.deepEqual(history.map(item => item.acao), ["criado", "atualizado"]);
  db.close();
});

test("referência inexistente é rejeitada", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  await assert.rejects(() => createProduct(db, product({ categoria_id: 999 }), userId),
    error => error instanceof ProductError && error.code === "invalid_reference");
  db.close();
});

test("desativação é bloqueada quando existe saldo positivo", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  db.raw.prepare("INSERT INTO estoques(produto_id,saldo) VALUES (?,?)").run(created.id, 3);
  await assert.rejects(() => import("../src/db/products.js").then(m =>
    m.deactivateProduct(db, created.id, "produto fora de linha", userId)
  ), error => error instanceof ProductError && error.code === "stock_not_empty");
  assert.equal((await getProductById(db, created.id, true)).ativo, true);
  db.close();
});

test("desativação sem saldo encerra compatibilidade e registra os dois históricos", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  const vehicleId = Number(db.raw.prepare(`
    INSERT INTO veiculos(marca,modelo,ano_inicio,ano_fim) VALUES (?,?,?,?)
  `).run("Fiat", "Uno", 2010, 2015).lastInsertRowid);
  const compatibilityId = Number(db.raw.prepare(`
    INSERT INTO compatibilidades(produto_id,veiculo_id,fonte,confirmado_por_usuario_id)
    VALUES (?,?,?,?)
  `).run(created.id, vehicleId, "Catálogo oficial", userId).lastInsertRowid);
  const { deactivateProduct } = await import("../src/db/products.js");
  const result = await deactivateProduct(db, created.id, "produto descontinuado", userId);
  assert.equal(result.ativo, false);
  const compatibility = db.raw.prepare("SELECT ativo, motivo_desativacao FROM compatibilidades WHERE id=?").get(compatibilityId);
  assert.equal(compatibility.ativo, 0);
  assert.equal(compatibility.motivo_desativacao, "produto desativado");
  const productEvents = await productHistory(db, created.id);
  assert.deepEqual(productEvents.map(item => item.acao), ["criado", "desativado"]);
  const compatibilityEvents = db.raw.prepare("SELECT acao, observacao FROM compatibilidade_historico WHERE compatibilidade_id=?").all(compatibilityId);
  assert.equal(compatibilityEvents.length, 1);
  assert.equal(compatibilityEvents[0].acao, "desativada");
  assert.equal(compatibilityEvents[0].observacao, "produto desativado");
  db.close();
});

test("reativa produto inativo e registra histórico", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  const { deactivateProduct, reactivateProduct } = await import("../src/db/products.js");
  await deactivateProduct(db, created.id, "produto descontinuado", userId);
  const reactivated = await reactivateProduct(db, created.id, userId);
  assert.equal(reactivated.ativo, true);
  assert.equal(reactivated.motivo_desativacao, null);
  const events = await productHistory(db, created.id);
  assert.deepEqual(events.map(item => item.acao), ["criado", "desativado", "reativado"]);
  db.close();
});

test("não reativa produto que já está ativo", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createProduct(db, product(), userId);
  const { reactivateProduct } = await import("../src/db/products.js");
  await assert.rejects(() => reactivateProduct(db, created.id, userId),
    error => error instanceof ProductError && error.code === "already_active");
  db.close();
});

test("rejeita filtro de nome acima do limite LIKE do D1",async()=>{
 const db=createD1TestAdapter();
 await assert.rejects(()=>listProducts(db,{nome:"a".repeat(60)}),e=>e instanceof ProductError&&e.code==="search_too_long");
 db.close();
});
