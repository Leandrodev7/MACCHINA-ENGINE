import { argon2id, argon2Verify } from "hash-wasm";

const ARGON2_PARAMETERS = Object.freeze({
  iterations: 3,
  parallelism: 4,
  memorySize: 65_536,
  hashLength: 32
});

const encoder = new TextEncoder();

function assertPassword(password) {
  if (typeof password !== "string" || password.length < 1 || password.length > 128) {
    throw new TypeError("Senha inválida.");
  }
}

function randomSalt() {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return salt;
}

/**
 * Gera PHC Argon2id compatível com argon2-cffi:
 * v=19, m=65536 KiB, t=3, p=4, digest=32 bytes.
 */
export async function hashPassword(password) {
  assertPassword(password);
  return argon2id({
    password: encoder.encode(password),
    salt: randomSalt(),
    iterations: ARGON2_PARAMETERS.iterations,
    parallelism: ARGON2_PARAMETERS.parallelism,
    memorySize: ARGON2_PARAMETERS.memorySize,
    hashLength: ARGON2_PARAMETERS.hashLength,
    outputType: "encoded"
  });
}

/**
 * Verifica hashes PHC Argon2id. Falha fechada para formatos ou parâmetros
 * fora do perfil esperado; não converte nem rebaixa algoritmos silenciosamente.
 */
export async function verifyPassword(password, encodedHash) {
  assertPassword(password);
  if (typeof encodedHash !== "string" || encodedHash.length > 512) return false;

  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/.exec(encodedHash);
  if (!match) return false;

  const [, memory, iterations, parallelism] = match;
  if (
    Number(memory) !== ARGON2_PARAMETERS.memorySize ||
    Number(iterations) !== ARGON2_PARAMETERS.iterations ||
    Number(parallelism) !== ARGON2_PARAMETERS.parallelism
  ) return false;

  try {
    return await argon2Verify({ password: encoder.encode(password), hash: encodedHash });
  } catch {
    return false;
  }
}

export { ARGON2_PARAMETERS };
