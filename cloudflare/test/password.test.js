import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, ARGON2_PARAMETERS } from "../src/security/password.js";

test("perfil Argon2id mantém os parâmetros do sistema Python", () => {
  assert.deepEqual(ARGON2_PARAMETERS, {
    iterations: 3,
    parallelism: 4,
    memorySize: 65_536,
    hashLength: 32
  });
});

test("hash Argon2id é PHC v19 e valida a senha original", async () => {
  const hash = await hashPassword("Senha-forte-2026!");
  assert.match(hash, /^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
  assert.equal(await verifyPassword("Senha-forte-2026!", hash), true);
  assert.equal(await verifyPassword("Senha-errada-2026!", hash), false);
});

test("verificação rejeita algoritmo, versão e parâmetros diferentes", async () => {
  assert.equal(await verifyPassword("Senha-forte-2026!", "$2b$12$invalid"), false);
  assert.equal(await verifyPassword("Senha-forte-2026!", "$argon2id$v=16$m=65536,t=3,p=4$c2FsdHNhbHQ=$ZGlnZXN0"), false);
  assert.equal(await verifyPassword("Senha-forte-2026!", "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ=$ZGlnZXN0"), false);
});
