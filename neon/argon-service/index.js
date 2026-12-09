import { timingSafeEqual } from "node:crypto";
import { argon2id, argon2Verify } from "hash-wasm";

const PARAMETERS = Object.freeze({
  iterations: 3,
  parallelism: 4,
  memorySize: 65_536,
  hashLength: 32
});
const encoder = new TextEncoder();

function authorized(request) {
  const configured = process.env.ARGON_API_KEY;
  const supplied = request.headers.get("Authorization") || "";
  if (typeof configured !== "string" || configured.length < 32 ||
      !supplied.startsWith("Bearer ")) return false;
  const token = supplied.slice(7);
  const a = Buffer.from(configured, "utf8");
  const b = Buffer.from(token, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJson(request) {
  if (Number(request.headers.get("content-length") || 0) > 8192) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 8192) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function response(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return argon2id({
    password: encoder.encode(password),
    salt,
    iterations: PARAMETERS.iterations,
    parallelism: PARAMETERS.parallelism,
    memorySize: PARAMETERS.memorySize,
    hashLength: PARAMETERS.hashLength,
    outputType: "encoded"
  });
}

async function verifyPassword(password, encodedHash) {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/.exec(encodedHash);
  if (!match) return false;
  if (Number(match[1]) !== PARAMETERS.memorySize ||
      Number(match[2]) !== PARAMETERS.iterations ||
      Number(match[3]) !== PARAMETERS.parallelism) return false;
  try {
    return await argon2Verify({ password: encoder.encode(password), hash: encodedHash });
  } catch {
    return false;
  }
}

const handler = {
  async fetch(request) {
    if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
    if (!authorized(request)) return response({ error: "unauthorized" }, 401);
    const data = await readJson(request);
    if (!data || typeof data.password !== "string" ||
        data.password.length < 1 || data.password.length > 128) {
      return response({ error: "invalid_request" }, 422);
    }
    try {
      if (data.operation === "hash" &&
          Object.keys(data).every(key => ["operation", "password"].includes(key))) {
        return response({ hash: await hashPassword(data.password) });
      }
      if (data.operation === "verify" &&
          Object.keys(data).every(key => ["operation", "password", "hash"].includes(key)) &&
          typeof data.hash === "string" && data.hash.length <= 512) {
        return response({ valid: await verifyPassword(data.password, data.hash) });
      }
      return response({ error: "invalid_request" }, 422);
    } catch {
      return response({ error: "password_operation_failed" }, 500);
    }
  }
};

export default handler;
