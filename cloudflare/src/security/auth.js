import { findUserForLogin, createSession, findSessionByTokenHash, revokeSession, reserveLoginAttempt, clearLoginAttempts } from "../db/identity.js";
import { verifyPasswordRemote } from "./password-client.js";
import { generateSessionToken, hashSessionToken, hashLoginAttemptKey } from "./tokens.js";

const SESSION_SECONDS = 1800;
const FAKE_PASSWORD_HASH = "$argon2id$v=19$m=65536,t=3,p=4$r4ZWs/p2wyBa6EV70zHbEQ$WQLdck7GPbq9d3n1ptf0R3cwIRIjh33bg+btN843TNo";

function errorResponse(status, type, message, location = ["body"]) {
  return Response.json({
    detail: [{ type, loc: location, msg: message }]
  }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 8192) return null;
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export async function login(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "method_not_allowed", "Método não permitido.", ["method"]);
  }
  if (!env.DB) return errorResponse(503, "service_unavailable", "Serviço indisponível.");

  const body = await readJson(request);
  if (!body || typeof body.login !== "string" || typeof body.senha !== "string" ||
      body.login.trim().length < 3 || body.login.trim().length > 80 ||
      body.senha.length < 1 || body.senha.length > 128 ||
      Object.keys(body).some(key => !["login", "senha"].includes(key))) {
    return errorResponse(422, "validation_error", "Dados de acesso inválidos.");
  }

  const normalizedLogin = body.login.trim().toLowerCase();
  const clientAddress = request.headers.get("CF-Connecting-IP") || "unknown";
  const attemptKey = await hashLoginAttemptKey(normalizedLogin, clientAddress);
  const allowed = await reserveLoginAttempt(env.DB, attemptKey);
  if (!allowed) {
    return errorResponse(429, "rate_limit_error", "Muitas tentativas. Tente novamente mais tarde.");
  }

  const user = await findUserForLogin(env.DB, normalizedLogin);
  const storedHash = user?.senha_hash || FAKE_PASSWORD_HASH;
  let passwordMatches = false;
  try {
    passwordMatches = await verifyPasswordRemote(env, body.senha, storedHash);
  } catch {
    return errorResponse(503, "password_service_unavailable", "Serviço de autenticação temporariamente indisponível.");
  }

  if (!user || !user.ativo || !passwordMatches) {
    return errorResponse(401, "authentication_error", "Credenciais inválidas.");
  }

  await clearLoginAttempts(env.DB, attemptKey);
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  const created = await createSession(env.DB, user.id, await hashSessionToken(token), expiresAt);
  if (!created) return errorResponse(401, "authentication_error", "Credenciais inválidas.");

  return Response.json({
    token,
    tipo: "Bearer",
    expira_em: expiresAt
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function authenticate(request, env) {
  if (!env.DB) return { response: errorResponse(503, "service_unavailable", "Serviço indisponível.") };
  const header = request.headers.get("Authorization");
  if (!header || header.length > 520) {
    return { response: errorResponse(401, "authentication_error", "Autenticação necessária.", ["headers", "Authorization"]) };
  }
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" ||
      parts[1].length < 32 || parts[1].length > 128) {
    return { response: errorResponse(401, "authentication_error", "Autenticação necessária.", ["headers", "Authorization"]) };
  }

  const tokenHash = await hashSessionToken(parts[1]);
  const session = await findSessionByTokenHash(env.DB, tokenHash);
  if (!session) {
    return { response: errorResponse(401, "authentication_error", "Autenticação necessária.", ["headers", "Authorization"]) };
  }
  return { session, tokenHash };
}

export async function authRoute(request, env, pathname) {
  if (pathname === "/api/auth/login") return login(request, env);

  if (pathname === "/api/auth/me") {
    if (request.method !== "GET") return errorResponse(405, "method_not_allowed", "Método não permitido.", ["method"]);
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    const { session } = auth;
    return Response.json({
      id: session.id,
      login: session.login,
      ativo: session.ativo,
      papel: session.papel,
      permissoes: [...session.permissoes].sort()
    }, { headers: { "Cache-Control": "no-store" } });
  }

  if (pathname === "/api/auth/logout") {
    if (request.method !== "POST") return errorResponse(405, "method_not_allowed", "Método não permitido.", ["method"]);
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    await revokeSession(env.DB, auth.tokenHash);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }

  return null;
}

export { SESSION_SECONDS };
