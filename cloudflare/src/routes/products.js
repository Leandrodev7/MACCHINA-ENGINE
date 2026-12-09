import { authenticate } from "../security/auth.js";
import {
  ProductError, createProduct, getProductById, getProductBySku,
  getProductByBarcode, listProducts, updateProduct, deactivateProduct,
  reactivateProduct, productHistory
} from "../db/products.js";

const PERMISSIONS = Object.freeze({
  read: "produto:ler",
  create: "produto:criar",
  update: "produto:atualizar",
  deactivate: "produto:excluir"
});

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function apiError(status, type, message, location = ["body"]) {
  return json({ detail: [{ type, loc: location, msg: message }] }, status);
}

function productError(error) {
  const messages = {
    invalid_body: [422, "Dados do produto inválidos."],
    unknown_field: [422, "Campo não permitido."],
    invalid_nome: [422, "O nome deve ter entre 2 e 150 caracteres."],
    search_too_long: [422, "Pesquisa longa demais; reduza o termo."],
    invalid_sku: [422, "O SKU deve ter entre 3 e 40 caracteres e conter apenas letras, números e hífen."],
    invalid_codigo_barras: [422, "Código de barras inválido."],
    invalid_descricao: [422, "Descrição inválida."],
    invalid_reference: [422, "Referência inválida."],
    inactive_reference: [422, "Referência inativa."],
    reference_changed_during_write: [409, "Uma referência foi alterada durante a operação. Tente novamente."],
    duplicate_sku: [409, "SKU já cadastrado."],
    duplicate_barcode: [409, "Código de barras já cadastrado."],
    invalid_reason: [422, "O motivo deve ter entre 3 e 500 caracteres."],
    already_inactive: [409, "Produto já está inativo."],
    already_active: [409, "Produto já está ativo."],
    stock_not_empty: [409, "Produto possui saldo em estoque."]
  };
  const [status, message] = messages[error.code] || [500, "Não foi possível concluir a operação."];
  return apiError(status, "value_error", message, error.field ? ["body", error.field] : ["body"]);
}

function hasPermission(session, permission) {
  return session.permissoes.has(permission);
}

async function requireSession(request, env, permission) {
  const auth = await authenticate(request, env);
  if (auth.response) return { response: auth.response };
  if (!hasPermission(auth.session, permission)) {
    return { response: apiError(403, "authorization_error", "Acesso negado.", ["permissions"]) };
  }
  return auth;
}

async function readBody(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 8192) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function parsePositiveId(value) {
  if (!/^[1-9]\d{0,14}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function parseBoolean(value) {
  return value === "true";
}

export async function productsRoute(request, env, pathname, url) {
  if (!pathname.startsWith("/api/produtos") || !env.DB) {
    if (pathname.startsWith("/api/produtos") && !env.DB) {
      return apiError(503, "service_unavailable", "Serviço indisponível.");
    }
    return null;
  }

  try {
    if (pathname === "/api/produtos" || pathname === "/api/produtos/") {
      if (request.method === "GET") {
        const auth = await requireSession(request, env, PERMISSIONS.read);
        if (auth.response) return auth.response;
        const numberParam = (name, fallback) => {
          const raw = url.searchParams.get(name);
          if (raw === null) return fallback;
          if (!/^\d+$/.test(raw)) return NaN;
          return Number(raw);
        };
        const limit = numberParam("limit", 20);
        const offset = numberParam("offset", 0);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
            !Number.isSafeInteger(offset) || offset < 0) {
          return apiError(422, "validation_error", "Paginação inválida.", ["query"]);
        }
        const ordenar = url.searchParams.get("ordenar_por") || "id";
        const direcao = url.searchParams.get("direcao") || "asc";
        if (!["id", "sku", "nome", "criado_em", "atualizado_em"].includes(ordenar) ||
            !["asc", "desc"].includes(direcao)) {
          return apiError(422, "validation_error", "Ordenação inválida.", ["query"]);
        }
        return json(await listProducts(env.DB, {
          sku: url.searchParams.get("sku"),
          codigo_barras: url.searchParams.get("codigo_barras"),
          nome: url.searchParams.get("nome"),
          categoria_id: url.searchParams.has("categoria_id") ? Number(url.searchParams.get("categoria_id")) : null,
          marca_id: url.searchParams.has("marca_id") ? Number(url.searchParams.get("marca_id")) : null,
          fabricante_id: url.searchParams.has("fabricante_id") ? Number(url.searchParams.get("fabricante_id")) : null,
          incluir_inativos: parseBoolean(url.searchParams.get("incluir_inativos")),
          limit, offset, ordenar_por: ordenar, direcao
        }));
      }
      if (request.method === "POST") {
        const auth = await requireSession(request, env, PERMISSIONS.create);
        if (auth.response) return auth.response;
        const body = await readBody(request);
        if (!body) return apiError(422, "validation_error", "Corpo da requisição inválido.");
        const created = await createProduct(env.DB, body, auth.session.id);
        return json({ mensagem: "Produto validado com sucesso", produto: created }, 201);
      }
      return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
    }

    const skuMatch = pathname.match(/^\/api\/produtos\/sku\/([^/]+)$/);
    if (skuMatch) {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await requireSession(request, env, PERMISSIONS.read);
      if (auth.response) return auth.response;
      const item = await getProductBySku(env.DB, decodeURIComponent(skuMatch[1]), parseBoolean(url.searchParams.get("incluir_inativos")));
      return item ? json(item) : apiError(404, "not_found", "Produto não encontrado.", ["path", "sku"]);
    }

    const barcodeMatch = pathname.match(/^\/api\/produtos\/codigo-barras\/([^/]+)$/);
    if (barcodeMatch) {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await requireSession(request, env, PERMISSIONS.read);
      if (auth.response) return auth.response;
      const item = await getProductByBarcode(env.DB, decodeURIComponent(barcodeMatch[1]), parseBoolean(url.searchParams.get("incluir_inativos")));
      return item ? json(item) : apiError(404, "not_found", "Produto não encontrado.", ["path", "codigo_barras"]);
    }

    const historyMatch = pathname.match(/^\/api\/produtos\/([^/]+)\/historico$/);
    if (historyMatch) {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await requireSession(request, env, PERMISSIONS.read);
      if (auth.response) return auth.response;
      const id = parsePositiveId(historyMatch[1]);
      if (!id) return apiError(422, "validation_error", "Identificador inválido.", ["path", "produto_id"]);
      if (!await getProductById(env.DB, id, true)) return apiError(404, "not_found", "Produto não encontrado.", ["path", "produto_id"]);
      return json(await productHistory(env.DB, id));
    }

    const reactivateMatch = pathname.match(/^\/api\/produtos\/([^/]+)\/reativar$/);
    if (reactivateMatch) {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
      const auth = await requireSession(request, env, PERMISSIONS.update);
      if (auth.response) return auth.response;
      const id = parsePositiveId(reactivateMatch[1]);
      if (!id) return apiError(422, "validation_error", "Identificador inválido.", ["path", "produto_id"]);
      const item = await reactivateProduct(env.DB, id, auth.session.id);
      return item ? json(item) : apiError(404, "not_found", "Produto não encontrado.", ["path", "produto_id"]);
    }

    const idMatch = pathname.match(/^\/api\/produtos\/([^/]+)$/);
    if (idMatch) {
      const id = parsePositiveId(idMatch[1]);
      if (!id) return apiError(422, "validation_error", "Identificador inválido.", ["path", "produto_id"]);

      if (request.method === "GET") {
        const auth = await requireSession(request, env, PERMISSIONS.read);
        if (auth.response) return auth.response;
        const item = await getProductById(env.DB, id, parseBoolean(url.searchParams.get("incluir_inativos")));
        return item ? json(item) : apiError(404, "not_found", "Produto não encontrado.", ["path", "produto_id"]);
      }
      if (request.method === "PUT") {
        const auth = await requireSession(request, env, PERMISSIONS.update);
        if (auth.response) return auth.response;
        const body = await readBody(request);
        if (!body) return apiError(422, "validation_error", "Corpo da requisição inválido.");
        const item = await updateProduct(env.DB, id, body, auth.session.id);
        return item ? json(item) : apiError(404, "not_found", "Produto não encontrado.", ["path", "produto_id"]);
      }
      if (request.method === "DELETE") {
        const auth = await requireSession(request, env, PERMISSIONS.deactivate);
        if (auth.response) return auth.response;
        const body = await readBody(request);
        if (!body || Object.keys(body).length !== 1 || typeof body.motivo !== "string") {
          return apiError(422, "validation_error", "Informe o motivo da desativação.", ["body", "motivo"]);
        }
        const item = await deactivateProduct(env.DB, id, body.motivo, auth.session.id);
        if (!item) return apiError(404, "not_found", "Produto não encontrado.", ["path", "produto_id"]);
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      }
      return apiError(405, "method_not_allowed", "Método não permitido.", ["method"]);
    }

    return apiError(404, "not_found", "Rota não encontrada.");
  } catch (error) {
    if (error instanceof ProductError) return productError(error);
    if (error instanceof URIError) return apiError(422, "validation_error", "Parâmetro inválido.", ["path"]);
    return apiError(500, "internal_error", "Não foi possível concluir a operação.");
  }
}
