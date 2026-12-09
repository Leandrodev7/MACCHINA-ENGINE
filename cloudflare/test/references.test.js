import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  createReference, listReferences, getReference, updateReference,
  deactivateReference, reactivateReference, referenceHistory, ReferenceError
} from "../src/db/references.js";

const migrations = [
  "0001_identity_catalog.sql",
  "0002_vehicle_stock_compatibility.sql",
  "0003_reference_history.sql",
  "0007_password_change_required.sql",
].map(name => readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), "utf8"));

function createD1TestAdapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(migrations.join("\n"));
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

test("cria referência, lista com filtro e mantém histórico", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createReference(db, "categorias", "Freios", userId);
  assert.equal(created.nome, "Freios");
  assert.equal(created.ativo, true);
  const listed = await listReferences(db, "categorias", { nome: "rei", limit: 10 });
  assert.equal(listed.total, 1);
  assert.equal(listed.itens[0].id, created.id);
  assert.equal((await referenceHistory(db, "categorias", created.id))[0].acao, "criado");
  db.close();
});

test("valida entidade, nome e duplicidade", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  await assert.rejects(() => createReference(db, "usuarios", "Inválida", userId),
    error => error instanceof ReferenceError && error.code === "invalid_entity");
  await assert.rejects(() => createReference(db, "marcas", "x", userId),
    error => error instanceof ReferenceError && error.code === "invalid_name");
  await createReference(db, "marcas", "Bosch", userId);
  await assert.rejects(() => createReference(db, "marcas", "Bosch", userId),
    error => error instanceof ReferenceError && error.code === "duplicate_name");
  db.close();
});

test("atualiza referência e registra evento", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createReference(db, "fabricantes", "Fabricante A", userId);
  const updated = await updateReference(db, "fabricantes", created.id, "Fabricante B", userId);
  assert.equal(updated.nome, "Fabricante B");
  assert.deepEqual((await referenceHistory(db, "fabricantes", created.id)).map(x => x.acao), ["criado", "atualizado"]);
  db.close();
});

test("impede desativar categoria vinculada a produto ativo", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const category = await createReference(db, "categorias", "Filtros", userId);
  db.raw.prepare("INSERT INTO produtos(nome,sku,categoria_id) VALUES (?,?,?)")
    .run("Filtro óleo", "FILTRO-01", category.id);
  await assert.rejects(() => deactivateReference(db, "categorias", category.id, "categoria em revisão", userId),
    error => error instanceof ReferenceError && error.code === "reference_in_use");
  assert.equal((await getReference(db, "categorias", category.id)).ativo, true);
  db.close();
});

test("desativa e reativa fornecedor com histórico append-only", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createReference(db, "fornecedores", "Fornecedor Um", userId);
  const inactive = await deactivateReference(db, "fornecedores", created.id, "contrato encerrado", userId);
  assert.equal(inactive.ativo, false);
  const active = await reactivateReference(db, "fornecedores", created.id, userId);
  assert.equal(active.ativo, true);
  assert.equal(active.motivo_desativacao, null);
  assert.deepEqual((await referenceHistory(db, "fornecedores", created.id)).map(x => x.acao),
    ["criado", "desativado", "reativado"]);
  db.close();
});

test("não desativa duas vezes nem reativa registro ativo", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db);
  const created = await createReference(db, "marcas", "Marca X", userId);
  await assert.rejects(() => reactivateReference(db, "marcas", created.id, userId),
    error => error instanceof ReferenceError && error.code === "already_active");
  await deactivateReference(db, "marcas", created.id, "marca removida", userId);
  await assert.rejects(() => deactivateReference(db, "marcas", created.id, "marca removida", userId),
    error => error instanceof ReferenceError && error.code === "already_inactive");
  db.close();
});

test("rejeita filtro de referência acima do limite LIKE do D1",async()=>{
 const db=createD1TestAdapter();
 await assert.rejects(()=>listReferences(db,"marcas",{nome:"a".repeat(60)}),e=>e instanceof ReferenceError&&e.code==="search_too_long");
 db.close();
});
