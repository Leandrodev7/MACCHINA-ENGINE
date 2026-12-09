import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import { createUser } from "../src/db/users.js";
import { hashPassword,verifyPassword } from "../src/security/password.js";
import { createSession } from "../src/db/identity.js";
import { hashSessionToken } from "../src/security/tokens.js";

const migration=readFileSync(fileURLToPath(new URL("../migrations/0001_identity_catalog.sql",import.meta.url)),"utf8");
const passwordMigration=readFileSync(fileURLToPath(new URL("../migrations/0007_password_change_required.sql",import.meta.url)),"utf8");
function createD1TestAdapter(){
 const sqlite=new DatabaseSync(":memory:");sqlite.exec("PRAGMA foreign_keys=ON");sqlite.exec(migration);sqlite.exec(passwordMigration);sqlite.exec(passwordMigration);
 return{
  prepare(sql){
   const statement=sqlite.prepare(sql);
   return{
    async first(...values){return statement.get(...values)??null;},
    async all(...values){return{results:statement.all(...values)};},
    async run(...values){const result=statement.run(...values);return{meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}};},
    bind(...values){return{
     first:async()=>statement.get(...values)??null,
     all:async()=>({results:statement.all(...values)}),
     run:async()=>{const result=statement.run(...values);return{meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}};}
    };}
   };
  },
  async batch(statements){
   sqlite.exec("BEGIN");
   try{const results=[];for(const statement of statements){const result=await statement.run();results.push({meta:{changes:Number(result.meta?.changes??result.changes),last_row_id:result.meta?.last_row_id}});}sqlite.exec("COMMIT");return results;}
   catch(error){sqlite.exec("ROLLBACK");throw error;}
  },
  close(){sqlite.close();},raw:sqlite
 };
}
const argonEnv = {
 ARGON_FUNCTION_URL:"https://argon.example/",
 ARGON_FUNCTION_KEY:"test-service-key-0123456789abcdef0123456789",
 ARGON_FETCH:async(_url,init)=>{
  assert.equal(init.headers.Authorization,"Bearer test-service-key-0123456789abcdef0123456789");
  const payload=JSON.parse(init.body);
  if(payload.operation==="verify")return Response.json({valid:await verifyPassword(payload.password,payload.hash)});
  if(payload.operation==="hash")return Response.json({hash:await hashPassword(payload.password)});
  return Response.json({error:"invalid_request"},{status:422});
 }
};
const request=(path,method="GET",body=null,headers={})=>new Request(`https://macchina.example${path}`,{
 method,headers:body?{"Content-Type":"application/json",...headers}:headers,
 body:body?JSON.stringify(body):undefined
});

test("login cria sessão hash-only, autentica, retorna permissões e revoga no logout",async()=>{
 const db=createD1TestAdapter();
 const user=await createUser(db,{login:"admin",senha:"SenhaForte123!",papel:"administrador"},hashPassword);
 const login=await worker.fetch(request("/api/auth/login","POST",{login:"admin",senha:"SenhaForte123!"}),{DB:db,...argonEnv});
 assert.equal(login.status,200);
 assert.ok(login.headers.get("content-security-policy"));
 const payload=await login.json();
 assert.equal(payload.tipo,"Bearer");assert.ok(payload.token);
 const stored=db.raw.prepare("SELECT token_hash FROM sessoes WHERE usuario_id=?").get(user.id);
 assert.equal(stored.token_hash.length,64);assert.notEqual(stored.token_hash,payload.token);
 const authHeaders={Authorization:`Bearer ${payload.token}`};
 const me=await worker.fetch(request("/api/auth/me","GET",null,authHeaders),{DB:db});
 assert.equal(me.status,200);
 const current=await me.json();
 assert.equal(current.login,"admin");assert.ok(current.permissoes.includes("usuario:gerenciar"));
 const logout=await worker.fetch(request("/api/auth/logout","POST",null,authHeaders),{DB:db});
 assert.equal(logout.status,204);
 const after=await worker.fetch(request("/api/auth/me","GET",null,authHeaders),{DB:db});
 assert.equal(after.status,401);
 db.close();
});

test("login inválido retorna erro genérico e não cria sessão",async()=>{
 const db=createD1TestAdapter();
 await createUser(db,{login:"admin",senha:"SenhaForte123!",papel:"administrador"},hashPassword);
 const response=await worker.fetch(request("/api/auth/login","POST",{login:"admin",senha:"SenhaErrada123!"}),{DB:db,...argonEnv});
 assert.equal(response.status,401);
 const body=await response.json();
 assert.equal(body.detail[0].msg,"Credenciais inválidas.");
 assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM sessoes").get().total,0);
 db.close();
});

test("login falha fechado quando o serviço Argon2id não está configurado",async()=>{
 const db=createD1TestAdapter();
 await createUser(db,{login:"admin",senha:"SenhaForte123!",papel:"administrador"},hashPassword);
 const response=await worker.fetch(request("/api/auth/login","POST",{login:"admin",senha:"SenhaForte123!"}),{DB:db});
 assert.equal(response.status,503);
 assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM sessoes").get().total,0);
 db.close();
});

test("criação administrativa de usuário usa Argon2 remoto e não expõe hash",async()=>{
 const db=createD1TestAdapter();
 const admin=await createUser(db,{login:"admin",senha:"SenhaForte123!",papel:"administrador"},hashPassword);
 const token="session-token-for-admin-000000000000000000000000";
 await createSession(db,admin.id,await hashSessionToken(token),"2099-01-01T00:00:00.000Z");
 const response=await worker.fetch(request("/api/usuarios/","POST",{
  login:"operador02",senha:"SenhaNova123!",papel:"operador"
 },{Authorization:`Bearer ${token}`}),{DB:db,...argonEnv});
 assert.equal(response.status,201);
 const body=await response.json();
 assert.equal(body.login,"operador02");
 assert.ok(Array.isArray(body.permissoes));
 assert.equal(Object.hasOwn(body,"senha_hash"),false);
 const stored=db.raw.prepare("SELECT senha_hash FROM usuarios WHERE id=?").get(body.id).senha_hash;
 assert.equal(await verifyPassword("SenhaNova123!",stored),true);
 db.close();
});
