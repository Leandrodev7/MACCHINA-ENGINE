import test from "node:test";
import assert from "node:assert/strict";
import { generateSessionToken, hashSessionToken, sha256Hex, hashLoginAttemptKey, hashIpAttemptKey } from "../src/security/tokens.js";

test("token de sessão tem 256 bits aleatórios em formato base64url", () => {
  const token = generateSessionToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(token, generateSessionToken());
});

test("token não é armazenado diretamente: persistência usa SHA-256", async () => {
  const token = "A".repeat(43);
  const digest = await hashSessionToken(token);
  assert.equal(digest, await sha256Hex(token));
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, token);
  await assert.rejects(() => hashSessionToken("curto"), /Token inválido/);
});

test("SHA-256 segue vetor conhecido", async () => {
  assert.equal(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
});

test("chave de limitação não persiste login e IP em texto puro", async () => {
  const key = await hashLoginAttemptKey("admin", "203.0.113.10");
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.notEqual(key, "admin|203.0.113.10");
});

test("chave de limite por IP é separada da chave por conta",async()=>{
 const ipKey=await hashIpAttemptKey("203.0.113.10");
 const accountKey=await hashLoginAttemptKey("ip","203.0.113.10");
 assert.match(ipKey,/^[a-f0-9]{64}$/);
 assert.notEqual(ipKey,accountKey);
});
