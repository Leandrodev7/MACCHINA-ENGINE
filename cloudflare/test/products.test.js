import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  createProduct, getProductById, getProductBySku, getProductByBarcode,
  listProducts, updateProduct, productHistory, ProductError
} from "../src/db/products.js";

const migration = readFileSync(fileURLToPath(new URL("../migrations/0001_identity_catalog.sql", import.meta.url)), "utf8");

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
