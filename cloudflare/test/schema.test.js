import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const migrationPath = fileURLToPath(new URL("../migrations/0001_identity_catalog.sql", import.meta.url));
const migration = readFileSync(migrationPath, "utf8");
const passwordMigration = readFileSync(fileURLToPath(new URL("../migrations/0007_password_change_required.sql", import.meta.url)), "utf8");

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(migration);
  db.exec(passwordMigration);
  return db;
}

test("migration cria identidade, catálogo e índices", () => {
  const db = database();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x => x.name);
  for (const name of ["papeis", "permissoes", "papel_permissao", "usuarios", "sessoes", "tentativas_login", "categorias", "marcas", "fabricantes", "produtos", "produto_historico"]) {
    assert.ok(tables.includes(name), `tabela ausente: ${name}`);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM papeis").get().n, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM permissoes").get().n, 17);
  assert.equal(db.prepare("PRAGMA table_info(usuarios)").all().some(column => column.name === "deve_trocar_senha"), true);
  db.close();
});

test("papel operador não recebe permissão administrativa", () => {
  const db = database();
  const result = db.prepare(`
    SELECT q.codigo FROM papel_permissao pp
    JOIN papeis p ON p.id = pp.papel_id
    JOIN permissoes q ON q.id = pp.permissao_id
    WHERE p.codigo = 'operador'
  `).all().map(x => x.codigo);
  assert.ok(result.includes("produto:ler"));
  assert.ok(result.includes("estoque:movimentar"));
  assert.ok(!result.includes("usuario:gerenciar"));
  assert.ok(!result.includes("produto:excluir"));
  db.close();
});

test("índice parcial impede código de barras duplicado não vazio", () => {
  const db = database();
  db.prepare("INSERT INTO produtos(nome,sku,codigo_barras) VALUES (?,?,?)").run("Pastilha", "PAST-001", "7890001");
  assert.throws(() => db.prepare("INSERT INTO produtos(nome,sku,codigo_barras) VALUES (?,?,?)").run("Pastilha 2", "PAST-002", "7890001"));
  db.prepare("INSERT INTO produtos(nome,sku,codigo_barras) VALUES (?,?,?)").run("Filtro", "FILT-001", null);
  db.prepare("INSERT INTO produtos(nome,sku,codigo_barras) VALUES (?,?,?)").run("Filtro 2", "FILT-002", "");
  db.close();
});

test("histórico de produto bloqueia UPDATE e DELETE", () => {
  const db = database();
  const papel = db.prepare("SELECT id FROM papeis WHERE codigo='administrador'").get().id;
  const user = db.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)").run("admin", "hash-nao-utilizavel", papel).lastInsertRowid;
  const product = db.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)").run("Pastilha", "PAST-001").lastInsertRowid;
  const history = db.prepare("INSERT INTO produto_historico(produto_id,acao,usuario_id) VALUES (?,?,?)").run(product, "criado", user).lastInsertRowid;
  assert.throws(() => db.prepare("UPDATE produto_historico SET observacao='alterado' WHERE id=?").run(history), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM produto_historico WHERE id=?").run(history), /append-only/);
  db.close();
});

test("chaves estrangeiras impedem usuário com papel inexistente", () => {
  const db = database();
  assert.throws(() => db.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)").run("quebrado", "hash", 999));
  db.close();
});
