import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const request = (path, method = "GET") =>
  new Request(`https://macchina.example${path}`, { method });

test("health responde sem depender do banco", async () => {
  const response = await worker.fetch(request("/api/health"), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "macchina-engine-api"
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(response.headers.get("content-security-policy"));
});

test("health rejeita métodos diferentes de GET", async () => {
  const response = await worker.fetch(request("/api/health", "POST"), {});
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});

test("readiness não declara pronto sem D1 configurado", async () => {
  const response = await worker.fetch(request("/api/ready"), {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: "not_ready",
    reason: "database_not_configured"
  });
});

test("readiness consulta D1 antes de declarar pronto", async () => {
  const db = {
    prepare(sql) {
      assert.equal(sql, "SELECT 1 AS ready");
      return { first: async () => ({ ready: 1 }) };
    }
  };
  const response = await worker.fetch(request("/api/ready"), { DB: db });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready", database: "ok" });
});

test("falha de D1 mantém readiness indisponível", async () => {
  const db = {
    prepare() {
      return { first: async () => { throw new Error("internal database detail"); } };
    }
  };
  const response = await worker.fetch(request("/api/ready"), { DB: db });
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.deepEqual(JSON.parse(body), {
    status: "not_ready",
    reason: "database_unavailable"
  });
  assert.doesNotMatch(body, /internal database detail/);
});

test("rotas de API desconhecidas retornam 404 JSON", async () => {
  const response = await worker.fetch(request("/api/admin"), {});
  assert.equal(response.status, 404);
  assert.ok(response.headers.get("content-type").includes("application/json"));
});

test("frontend recebe cabeçalhos de segurança", async () => {
  const assets = {
    fetch: async () => new Response("<main>MACCHINA</main>", {
      headers: { "Content-Type": "text/html" }
    })
  };
  const response = await worker.fetch(request("/"), { ASSETS: assets });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
});

test("login é roteado e exige D1", async () => {
  const response = await worker.fetch(new Request("https://macchina.example/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: "admin", senha: "senha-segura" })
  }), {});
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("content-security-policy") !== null, true);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("endpoint de identidade exige autenticação", async () => {
  const db = { prepare() { throw new Error("não deveria consultar banco sem token"); } };
  const response = await worker.fetch(request("/api/auth/me"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-type").includes("application/json"));
  assert.ok(response.headers.get("content-security-policy"));
});

test("catálogo não permite leitura anônima", async () => {
  const db = { prepare() { throw new Error("não deveria consultar banco sem token"); } };
  const response = await worker.fetch(request("/api/produtos"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("rota de produtos sem D1 falha fechada", async () => {
  const response = await worker.fetch(request("/api/produtos"), {});
  assert.equal(response.status, 503);
});

test("referências sem D1 falham fechadas", async () => {
  const response = await worker.fetch(request("/api/referencias/categorias"), {});
  assert.equal(response.status, 503);
});

test("referências exigem permissão no servidor", async () => {
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/referencias/categorias"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("resumo de estoque exige autenticação no servidor", async () => {
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/estoque/resumo"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("veículos exigem autenticação e D1", async () => {
  const noDb = await worker.fetch(request("/api/veiculos/"), {});
  assert.equal(noDb.status, 503);
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/veiculos/"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("compatibilidade exige permissão de leitura no servidor", async () => {
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/compatibilidade/produtos/1"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("prefixos parecidos não são tratados como rotas válidas", async () => {
  const response = await worker.fetch(request("/api/veiculos-falso"), {});
  assert.equal(response.status, 404);
});

test("gestão de usuários exige D1 e permissão administrativa", async () => {
  const noDb = await worker.fetch(request("/api/usuarios/"), {});
  assert.equal(noDb.status, 503);
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/usuarios/"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("orçamentos exigem autenticação e permissão no servidor", async () => {
  const noDb = await worker.fetch(request("/api/orcamentos/"), {});
  assert.equal(noDb.status, 503);
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  const response = await worker.fetch(request("/api/orcamentos/"), { DB: db });
  assert.equal(response.status, 401);
  assert.ok(response.headers.get("content-security-policy"));
});

test("referências usam os caminhos públicos esperados pelo frontend", async () => {
  const db = { prepare() { throw new Error("consulta não esperada sem token"); } };
  for (const path of ["/api/categorias/", "/api/marcas/", "/api/fabricantes/", "/api/fornecedores/"]) {
    const response = await worker.fetch(request(path), { DB: db });
    assert.equal(response.status, 401, path);
    assert.ok(response.headers.get("content-security-policy"), path);
  }
});
