import { authenticate } from "../security/auth.js";
import {
  ReferenceError, listReferences, getReference, createReference,
  updateReference, deactivateReference, reactivateReference, referenceHistory
} from "../db/references.js";

const VALID_ENTITIES = new Set(["categorias", "marcas", "fabricantes", "fornecedores"]);
const READ = "referencia:ler";
const MANAGE = "referencia:gerenciar";
function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function fail(status, type, message, loc = ["body"]) {
  return json({ detail: [{ type, loc, msg: message }] }, status);
}
function positiveId(value) {
  if (!/^[1-9]\d{0,14}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}
async function session(request, env, permission) {
  const auth = await authenticate(request, env);
  if (auth.response) return { response: auth.response };
  if (!auth.session.permissoes.has(permission)) {
    return { response: fail(403, "authorization_error", "Acesso negado.", ["permissions"]) };
  }
  return auth;
}
async function body(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 8192) return null;
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
function error(error) {
  const map = {
    invalid_entity: [404, "not_found", "Entidade de referência inválida."],
    search_too_long: [422, "validation_error", "Pesquisa longa demais; reduza o termo."],
    invalid_name: [422, "validation_error", "O nome deve ter entre 2 e 120 caracteres."],
    duplicate_name: [409, "value_error", "Já existe um registro com este nome."],
    invalid_reason: [422, "validation_error", "O motivo deve ter entre 3 e 500 caracteres."],
    already_inactive: [409, "conflict", "Registro já está inativo."],
    already_active: [409, "conflict", "Registro já está ativo."],
    reference_in_use: [409, "conflict", "Existem produtos ativos vinculados a este registro."],
    inactive_reference: [409, "conflict", "Registro inativo não pode ser alterado."]
  };
  const [status, type, message] = map[error.code] || [500, "internal_error", "Não foi possível concluir a operação."];
  return fail(status, type, message);
}
export async function referencesRoute(request, env, pathname, url) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "api") return null;

  let entity = null;
  let routeParts = [];
  if (parts[1] === "referencias") {
    entity = parts[2] || null;
    routeParts = parts.slice(3);
  } else if (VALID_ENTITIES.has(parts[1])) {
    // Compatibilidade com os caminhos consumidos pelo frontend original.
    entity = parts[1];
    routeParts = parts.slice(2);
  } else {
    return null;
  }

  if (!entity || !VALID_ENTITIES.has(entity) || routeParts.length > 2) {
    return fail(404, "not_found", "Rota não encontrada.");
  }
  if (!env.DB) return fail(503, "service_unavailable", "Serviço indisponível.");

  const id = routeParts[0] ? positiveId(routeParts[0]) : null;
  if (routeParts[0] && !id) {
    return fail(422, "validation_error", "Identificador inválido.", ["path", "registro_id"]);
  }

  try {
    if (routeParts.length === 0) {
      if (request.method === "GET") {
        const auth = await session(request, env, READ);
        if (auth.response) return auth.response;
        const limit = Number(url.searchParams.get("limit") || 20);
        const offset = Number(url.searchParams.get("offset") || 0);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
          return fail(422, "validation_error", "Paginação inválida.", ["query"]);
        }
        return json(await listReferences(env.DB, entity, {
          nome: url.searchParams.get("nome"),
          incluir_inativos: url.searchParams.get("incluir_inativos") === "true",
          limit, offset
        }));
      }
      if (request.method === "POST") {
        const auth = await session(request, env, MANAGE);
        if (auth.response) return auth.response;
        const data = await body(request);
        if (!data || Object.keys(data).length !== 1 || typeof data.nome !== "string") {
          return fail(422, "validation_error", "Dados da referência inválidos.");
        }
        return json(await createReference(env.DB, entity, data.nome, auth.session.id), 201);
      }
      return fail(405, "method_not_allowed", "Método não permitido.", ["method"]);
    }

    const history = routeParts[1] === "historico";
    const reactivate = routeParts[1] === "reativar";
    if (history && routeParts.length === 2) {
      if (request.method !== "GET") return fail(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await session(request, env, READ);
      if (auth.response) return auth.response;
      if (!await getReference(env.DB, entity, id)) {
        return fail(404, "not_found", "Registro não encontrado.", ["path", "registro_id"]);
      }
      return json(await referenceHistory(env.DB, entity, id));
    }
    if (reactivate && routeParts.length === 2) {
      if (request.method !== "POST") return fail(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await session(request, env, MANAGE);
      if (auth.response) return auth.response;
      const result = await reactivateReference(env.DB, entity, id, auth.session.id);
      return result ? json(result) : fail(404, "not_found", "Registro não encontrado.", ["path", "registro_id"]);
    }
    if (routeParts.length !== 1) return fail(404, "not_found", "Rota não encontrada.");

    if (request.method === "GET") {
      const auth = await session(request, env, READ);
      if (auth.response) return auth.response;
      const result = await getReference(env.DB, entity, id);
      return result ? json(result) : fail(404, "not_found", "Registro não encontrado.", ["path", "registro_id"]);
    }
    if (request.method === "PUT") {
      const auth = await session(request, env, MANAGE);
      if (auth.response) return auth.response;
      const data = await body(request);
      if (!data || Object.keys(data).length !== 1 || typeof data.nome !== "string") {
        return fail(422, "validation_error", "Dados da referência inválidos.");
      }
      const result = await updateReference(env.DB, entity, id, data.nome, auth.session.id);
      return result ? json(result) : fail(404, "not_found", "Registro não encontrado.", ["path", "registro_id"]);
    }
    if (request.method === "DELETE") {
      const auth = await session(request, env, MANAGE);
      if (auth.response) return auth.response;
      const data = await body(request);
      if (!data || Object.keys(data).length !== 1 || typeof data.motivo !== "string") {
        return fail(422, "validation_error", "Informe o motivo da desativação.");
      }
      const result = await deactivateReference(env.DB, entity, id, data.motivo, auth.session.id);
      return result ? new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }) :
        fail(404, "not_found", "Registro não encontrado.", ["path", "registro_id"]);
    }
    return fail(405, "method_not_allowed", "Método não permitido.", ["method"]);
  } catch (e) {
    if (e instanceof ReferenceError) return error(e);
    return fail(500, "internal_error", "Não foi possível concluir a operação.");
  }
}
