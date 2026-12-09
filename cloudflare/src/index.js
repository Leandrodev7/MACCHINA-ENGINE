const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains"
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

import { authRoute } from "./security/auth.js";
import { productsRoute } from "./routes/products.js";
import { referencesRoute } from "./routes/references.js";
import { stockRoute } from "./routes/stock.js";
import { vehiclesRoute } from "./routes/vehicles.js";
import { usersRoute } from "./routes/users.js";
import { quotesRoute } from "./routes/quotes.js";


async function handleApi(request, env) {
  const url = new URL(request.url);

  const authResponse = await authRoute(request, env, url.pathname);
  if (authResponse) return withSecurityHeaders(authResponse);

  const productsResponse = await productsRoute(request, env, url.pathname, url);
  if (productsResponse) return withSecurityHeaders(productsResponse);

  const referencesResponse = await referencesRoute(request, env, url.pathname, url);
  if (referencesResponse) return withSecurityHeaders(referencesResponse);

  const stockResponse = await stockRoute(request, env, url.pathname, url);
  if (stockResponse) return withSecurityHeaders(stockResponse);

  const vehiclesResponse = await vehiclesRoute(request, env, url.pathname, url);
  if (vehiclesResponse) return withSecurityHeaders(vehiclesResponse);

  const usersResponse = await usersRoute(request, env, url.pathname);
  if (usersResponse) return withSecurityHeaders(usersResponse);

  const quotesResponse = await quotesRoute(request, env, url.pathname, url);
  if (quotesResponse) return withSecurityHeaders(quotesResponse);

  if (url.pathname === "/api/health") {
    if (request.method !== "GET") {
      return json({ error: "Método não permitido." }, 405, { Allow: "GET" });
    }
    return json({ status: "ok", service: "macchina-engine-api" });
  }

  if (url.pathname === "/api/ready") {
    if (request.method !== "GET") {
      return json({ error: "Método não permitido." }, 405, { Allow: "GET" });
    }
    if (!env.DB) {
      return json({ status: "not_ready", reason: "database_not_configured" }, 503);
    }
    try {
      await env.DB.prepare("SELECT 1 AS ready").first();
      return json({ status: "ready", database: "ok" });
    } catch {
      return json({ status: "not_ready", reason: "database_unavailable" }, 503);
    }
  }

  return json({ error: "Rota não encontrada." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return handleApi(request, env);
    }

    if (!env.ASSETS) {
      return json({ error: "Frontend não configurado." }, 503);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      headers.set(name, value);
    }
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers
    });
  }
};

export { SECURITY_HEADERS };
