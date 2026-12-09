import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  registerMovement, getStockBalance, listMovements, stockSummary,
  stockReconciliation, StockError
} from "../src/db/stock.js";

const migrations = [
  "0001_identity_catalog.sql",
  "0002_vehicle_stock_compatibility.sql",
  "0003_reference_history.sql",
  "0004_stock_movements.sql",
  "0007_password_change_required.sql",
].map(name => readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), "utf8"));

function createD1TestAdapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(migrations.join("\n"));
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const adapter = {
        async first(...values) { return statement.get(...values) ?? null; },
        async all(...values) { return { results: statement.all(...values) }; },
        async run(...values) {
          const result = statement.run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
        bind(...values) {
          return {
            first: async () => statement.get(...values) ?? null,
            all: async () => ({ results: statement.all(...values) }),
            run: async () => {
              const result = statement.run(...values);
              return { meta: { changes: Number(result.changes) } };
            }
          };
        }
      };
      return adapter;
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
function seed(db) {
  const roleId = db.raw.prepare("SELECT id FROM papeis WHERE codigo='administrador'").get().id;
  const userId = Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)")
    .run("admin", "hash", roleId).lastInsertRowid);
  const productId = Number(db.raw.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)")
    .run("Pastilha", "PAST-01").lastInsertRowid);
  const secondProductId = Number(db.raw.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)")
    .run("Filtro", "FILT-01").lastInsertRowid);
  return { userId, productId, secondProductId };
}
function movement(productId,userId,overrides={}) {
  return {
    produto_id:productId,tipo:"inventario",quantidade:10,motivo:"Inventário inicial",
    chave_operacao:"op-inicial-001",usuario_id:userId,movimentacao_origem_id:null,
    ...overrides
  };
}

test("inventário inicial cria ledger e atualiza saldo na mesma transação", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  const result=await registerMovement(db,movement(ids.productId,ids.userId));
  assert.equal(result.replay,false);
  assert.equal(result.movimentacao.saldo_anterior,0);
  assert.equal(result.movimentacao.saldo_posterior,10);
  assert.equal((await getStockBalance(db,ids.productId)).saldo,10);
  assert.equal((await stockReconciliation(db,ids.productId)).consistente,true);
  db.close();
});

test("idempotência retorna a mesma movimentação sem duplicar saldo", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  const input=movement(ids.productId,ids.userId);
  const first=await registerMovement(db,input);
  const replay=await registerMovement(db,input);
  assert.equal(replay.replay,true);
  assert.equal(replay.movimentacao.id,first.movimentacao.id);
  assert.equal((await getStockBalance(db,ids.productId)).saldo,10);
  db.close();
});

test("chave repetida com dados diferentes é conflito", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  const input=movement(ids.productId,ids.userId);
  await registerMovement(db,input);
  await assert.rejects(() => registerMovement(db,{...input,quantidade:11}),
    error => error instanceof StockError && error.code==="key_reused");
  db.close();
});

test("saída e entrada atualizam saldo e cadeia", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  await registerMovement(db,movement(ids.productId,ids.userId));
  await registerMovement(db,movement(ids.productId,ids.userId,{
    tipo:"saida",quantidade:3,motivo:"Venda balcão",chave_operacao:"op-saida-001"
  }));
  await registerMovement(db,movement(ids.productId,ids.userId,{
    tipo:"entrada",quantidade:2,motivo:"Devolução",chave_operacao:"op-entrada-01"
  }));
  assert.equal((await getStockBalance(db,ids.productId)).saldo,9);
  const audit=await stockReconciliation(db,ids.productId);
  assert.equal(audit.consistente,true);
  assert.equal(audit.total_movimentacoes,3);
  db.close();
});

test("saldo negativo e inventário posterior são bloqueados", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  await assert.rejects(() => registerMovement(db,movement(ids.productId,ids.userId,{
    tipo:"saida",quantidade:1,motivo:"Saída sem saldo",chave_operacao:"op-saida-002"
  })),error=>error instanceof StockError&&error.code==="insufficient_stock");
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM estoques WHERE produto_id=?").get(ids.productId).total,0);
  await registerMovement(db,movement(ids.productId,ids.userId));
  await assert.rejects(() => registerMovement(db,movement(ids.productId,ids.userId,{
    quantidade:8,motivo:"Novo inventário",chave_operacao:"op-inventario-02"
  })),error=>error instanceof StockError&&error.code==="inventory_not_initial");
  assert.equal((await getStockBalance(db,ids.productId)).saldo,10);
  db.close();
});

test("ajuste define saldo-alvo e respeita limite inteiro", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  await registerMovement(db,movement(ids.productId,ids.userId));
  await registerMovement(db,movement(ids.productId,ids.userId,{
    tipo:"ajuste",quantidade:4,motivo:"Contagem física",chave_operacao:"op-ajuste-001"
  }));
  assert.equal((await getStockBalance(db,ids.productId)).saldo,4);
  await assert.rejects(() => registerMovement(db,movement(ids.productId,ids.userId,{
    tipo:"ajuste",quantidade:2147483648,motivo:"Ajuste inválido",chave_operacao:"op-ajuste-002"
  })),error=>error instanceof StockError&&error.code==="invalid_quantity");
  db.close();
});

test("origem de movimentação deve pertencer ao mesmo produto", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  const first=await registerMovement(db,movement(ids.productId,ids.userId));
  await assert.rejects(() => registerMovement(db,movement(ids.secondProductId,ids.userId,{
    tipo:"entrada",quantidade:1,motivo:"Entrada vinculada",chave_operacao:"op-origem-001",
    movimentacao_origem_id:first.movimentacao.id
  })),error=>error instanceof StockError&&error.code==="invalid_origin");
  db.close();
});

test("movimentações são append-only", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  const result=await registerMovement(db,movement(ids.productId,ids.userId));
  assert.throws(() => db.raw.prepare("UPDATE movimentacoes_estoque SET motivo='alterado' WHERE id=?").run(result.movimentacao.id),/append-only/);
  assert.throws(() => db.raw.prepare("DELETE FROM movimentacoes_estoque WHERE id=?").run(result.movimentacao.id),/append-only/);
  db.close();
});

test("listagem, resumo e conferência expõem projeção consistente", async () => {
  const db=createD1TestAdapter(), ids=seed(db);
  await registerMovement(db,movement(ids.productId,ids.userId));
  const listed=await listMovements(db,{produto_id:ids.productId,limit:10});
  assert.equal(listed.total,1);
  const summary=await stockSummary(db);
  assert.equal(summary.produtos_ativos,2);
  assert.equal(summary.produtos_com_saldo,1);
  assert.equal(summary.saldo_total,10);
  assert.equal(summary.movimentacoes_recentes.length,1);
  assert.equal(await stockReconciliation(db,999),null);
  db.close();
});
