import { findUserForLogin, createSession, findSessionByTokenHash, revokeSession, reserveLoginAttempt, clearLoginAttempts, changePasswordAndRotateSession } from "../db/identity.js";
import { hashPasswordRemote, verifyPasswordRemote } from "./password-client.js";
import { generateSessionToken, hashSessionToken, hashLoginAttemptKey, hashIpAttemptKey } from "./tokens.js";

const SESSION_SECONDS = 1800;
const FAKE_PASSWORD_HASH = "$argon2id$v=19$m=65536,t=3,p=4$o2w11Bap7/Dd7S196lfJBw$4TVUHmtgkMfjRkaHWxfreqOP1GPd4GnUzYJekFlJu3g";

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
  const ipAttemptKey = await hashIpAttemptKey(clientAddress);
  const allowedByIp = await reserveLoginAttempt(env.DB, ipAttemptKey);
  const allowedByLogin = allowedByIp && await reserveLoginAttempt(env.DB, attemptKey);
  if (!allowedByIp || !allowedByLogin) {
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
  await clearLoginAttempts(env.DB, ipAttemptKey);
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
  const allowedDuringPasswordChange = new Set(["/api/auth/me","/api/auth/trocar-senha","/api/auth/logout"]);
  if (session.deve_trocar_senha && !allowedDuringPasswordChange.has(new URL(request.url).pathname)) {
    return { response: errorResponse(403,"password_change_required","Troque sua senha para continuar.",["password"]) };
  }
  return { session, tokenHash };
}

async function changePassword(request,env){
 if(request.method!=="POST")return errorResponse(405,"method_not_allowed","Método não permitido.",["method"]);
 const auth=await authenticate(request,env);if(auth.response)return auth.response;
 const body=await readJson(request);
 if(!body||Object.keys(body).some(k=>!["senha_atual","senha_nova"].includes(k))||
  typeof body.senha_atual!=="string"||typeof body.senha_nova!=="string"||
  body.senha_atual.length<1||body.senha_atual.length>128||
  body.senha_nova.length<8||body.senha_nova.length>128||
  !/\p{L}/u.test(body.senha_nova)||!/\p{N}/u.test(body.senha_nova)||!/[^\p{L}\p{N}]/u.test(body.senha_nova)){
  return errorResponse(422,"validation_error","A nova senha deve conter letras, números e caractere especial.");
 }
 if(body.senha_atual===body.senha_nova)return errorResponse(422,"validation_error","A nova senha deve ser diferente da senha atual.");
 const user=await findUserForLogin(env.DB,auth.session.login);
 if(!user||!user.ativo)return errorResponse(401,"authentication_error","Sessão inválida.");
 let currentValid=false;
 try{currentValid=await verifyPasswordRemote(env,body.senha_atual,user.senha_hash);}
 catch{return errorResponse(503,"password_service_unavailable","Serviço de senha temporariamente indisponível.");}
 if(!currentValid)return errorResponse(422,"invalid_current_password","Senha atual incorreta.",["body","senha_atual"]);
 let newHash;
 try{newHash=await hashPasswordRemote(env,body.senha_nova);}
 catch{return errorResponse(503,"password_service_unavailable","Serviço de senha temporariamente indisponível.");}
 const token=generateSessionToken(),expiresAt=new Date(Date.now()+SESSION_SECONDS*1000).toISOString();
 const changed=await changePasswordAndRotateSession(env.DB,user.id,user.senha_hash,newHash,await hashSessionToken(token),expiresAt);
 if(!changed)return errorResponse(409,"password_change_conflict","A senha foi alterada em outra sessão. Entre novamente.");
 return Response.json({token,tipo:"Bearer",expira_em:expiresAt},{headers:{"Cache-Control":"no-store"}});
}

export async function authRoute(request, env, pathname) {
  if (pathname === "/api/auth/login") return login(request, env);
  if (pathname === "/api/auth/trocar-senha") return changePassword(request,env);

  if (pathname === "/api/auth/me") {
    if (request.method !== "GET") return errorResponse(405, "method_not_allowed", "Método não permitido.", ["method"]);
    const auth = await authenticate(request, env);
    if (auth.response) return auth.response;
    const { session } = auth;
    return Response.json({
      id: session.id,
      login: session.login,
      ativo: session.ativo,
      deve_trocar_senha: session.deve_trocar_senha,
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
