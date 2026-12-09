import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  reserveLoginAttempt, clearLoginAttempts, findUserForLogin,
  createSession, findSessionByTokenHash, revokeSession,
  parseBearerAuthorization
} from "../src/db/identity.js";

const migration = readFileSync(fileURLToPath(new URL("../migrations/0001_identity_catalog.sql", import.meta.url)), "utf8");
const passwordMigration=readFileSync(fileURLToPath(new URL("../migrations/0007_password_change_required.sql",import.meta.url)),"utf8");

function createD1TestAdapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);sqlite.exec(passwordMigration);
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
    close() { sqlite.close(); },
    raw: sqlite
  };
}

function seedUser(db, login, role) {
  const roleId = db.raw.prepare("SELECT id FROM papeis WHERE codigo=?").get(role).id;
  return Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)")
    .run(login, "hash-de-teste", roleId).lastInsertRowid);
}

test("reserva no máximo cinco tentativas por chave dentro da janela", async () => {
  const db = createD1TestAdapter();
  const key = "a".repeat(64);
  const now = new Date("2026-12-09T16:00:00.000Z");
  for (let i = 0; i < 5; i++) assert.equal(await reserveLoginAttempt(db, key, now), true);
  assert.equal(await reserveLoginAttempt(db, key, now), false);
  db.close();
});

test("limpeza de tentativas remove somente a chave informada", async () => {
  const db = createD1TestAdapter();
  const a = "a".repeat(64), b = "b".repeat(64);
  const now = new Date("2026-12-09T16:00:00.000Z");
  await reserveLoginAttempt(db, a, now);
  await reserveLoginAttempt(db, b, now);
  await clearLoginAttempts(db, a);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM tentativas_login WHERE chave_hash=?").get(a).n, 0);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM tentativas_login WHERE chave_hash=?").get(b).n, 1);
  db.close();
});

test("consulta de identidade retorna permissões do papel sem elevar operador", async () => {
  const db = createD1TestAdapter();
  seedUser(db, "operador", "operador");
  const user = await findUserForLogin(db, "operador");
  assert.equal(user.ativo, true);
  assert.equal(user.papel, "operador");
  assert.ok(user.permissoes.has("estoque:movimentar"));
  assert.ok(!user.permissoes.has("usuario:gerenciar"));
  assert.equal(await findUserForLogin(db, "inexistente"), null);
  db.close();
});

test("sessão só é criada para usuário ativo e é revogável", async () => {
  const db = createD1TestAdapter();
  const userId = seedUser(db, "admin", "administrador");
  const tokenHash = "c".repeat(64);
  const expires = new Date("2026-12-09T16:30:00.000Z");
  assert.equal(await createSession(db, userId, tokenHash, expires.toISOString()), true);
  let session = await findSessionByTokenHash(db, tokenHash, new Date("2026-12-09T16:10:00.000Z"));
  assert.equal(session.login, "admin");
  assert.ok(session.permissoes.has("usuario:gerenciar"));
  assert.equal(await findSessionByTokenHash(db, tokenHash, new Date("2026-12-09T16:31:00.000Z")), null);
  await revokeSession(db, tokenHash, new Date("2026-12-09T16:11:00.000Z"));
  assert.equal(await findSessionByTokenHash(db, tokenHash, new Date("2026-12-09T16:12:00.000Z")), null);
  db.close();
});

test("parser Bearer rejeita formatos inválidos", () => {
  assert.equal(parseBearerAuthorization("Bearer " + "a".repeat(43)), "a".repeat(43));
  assert.equal(parseBearerAuthorization("Basic " + "a".repeat(43)), null);
  assert.equal(parseBearerAuthorization("Bearer curto"), null);
  assert.equal(parseBearerAuthorization(null), null);
});
