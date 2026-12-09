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
 const sqlite=new DatabaseSync(":memory:");sqlite.exec("PRAGMA foreign_keys=ON");sqlite.exec(migration);sqlite.exec(passwordMigration);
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
 db.raw.prepare("UPDATE usuarios SET deve_trocar_senha=0 WHERE id=?").run(admin.id);
 const token="session-token-for-admin-000000000000000000000000";
 await createSession(db,admin.id,await hashSessionToken(token),"2099-01-01T00:00:00.000Z");
 const response=await worker.fetch(request("/api/usuarios/","POST",{
  login:"operador02",senha:"SenhaNova123!",papel:"operador"
 },{Authorization:`Bearer ${token}`}),{DB:db,...argonEnv});
 assert.equal(response.status,201);
 const body=await response.json();
 assert.equal(body.login,"operador02");
 assert.equal(body.deve_trocar_senha,true);
 assert.ok(Array.isArray(body.permissoes));
 assert.equal(Object.hasOwn(body,"senha_hash"),false);
 const stored=db.raw.prepare("SELECT senha_hash FROM usuarios WHERE id=?").get(body.id).senha_hash;
 assert.equal(await verifyPassword("SenhaNova123!",stored),true);
 db.close();
});

test("primeiro acesso exige troca, revoga sessões antigas e libera a conta após troca",async()=>{
 const db=createD1TestAdapter();
 await createUser(db,{login:"operador",senha:"SenhaInicial123!",papel:"operador"},hashPassword);
 const login=await worker.fetch(request("/api/auth/login","POST",{login:"operador",senha:"SenhaInicial123!"}),{DB:db,...argonEnv});
 assert.equal(login.status,200);
 const first=await login.json();
 const oldHeaders={Authorization:`Bearer ${first.token}`};
 const me=await worker.fetch(request("/api/auth/me","GET",null,oldHeaders),{DB:db});
 assert.equal((await me.json()).deve_trocar_senha,true);
 const blocked=await worker.fetch(request("/api/produtos/","GET",null,oldHeaders),{DB:db});
 assert.equal(blocked.status,403);
 assert.equal((await blocked.json()).detail[0].type,"password_change_required");
 const changed=await worker.fetch(request("/api/auth/trocar-senha","POST",{
  senha_atual:"SenhaInicial123!",senha_nova:"SenhaDefinitiva456!"
 },oldHeaders),{DB:db,...argonEnv});
 assert.equal(changed.status,200);
 const rotated=await changed.json();
 assert.ok(rotated.token);
 const oldSession=await worker.fetch(request("/api/auth/me","GET",null,oldHeaders),{DB:db});
 assert.equal(oldSession.status,401);
 const newHeaders={Authorization:`Bearer ${rotated.token}`};
 const newMe=await worker.fetch(request("/api/auth/me","GET",null,newHeaders),{DB:db});
 assert.equal(newMe.status,200);
 assert.equal((await newMe.json()).deve_trocar_senha,false);
 const products=await worker.fetch(request("/api/produtos/","GET",null,newHeaders),{DB:db});
 assert.equal(products.status,200);
 const stored=db.raw.prepare("SELECT senha_hash,deve_trocar_senha FROM usuarios WHERE login='operador'").get();
 assert.equal(stored.deve_trocar_senha,0);
 assert.equal(await verifyPassword("SenhaDefinitiva456!",stored.senha_hash),true);
 db.close();
});

test("troca de senha rejeita senha atual incorreta e senha repetida",async()=>{
 const db=createD1TestAdapter();
 await createUser(db,{login:"operador",senha:"SenhaInicial123!",papel:"operador"},hashPassword);
 const login=await worker.fetch(request("/api/auth/login","POST",{login:"operador",senha:"SenhaInicial123!"}),{DB:db,...argonEnv});
 const token=(await login.json()).token,headers={Authorization:`Bearer ${token}`};
 const wrong=await worker.fetch(request("/api/auth/trocar-senha","POST",{
  senha_atual:"Errada123!",senha_nova:"SenhaDefinitiva456!"
 },headers),{DB:db,...argonEnv});
 assert.equal(wrong.status,422);
 const same=await worker.fetch(request("/api/auth/trocar-senha","POST",{
  senha_atual:"SenhaInicial123!",senha_nova:"SenhaInicial123!"
 },headers),{DB:db,...argonEnv});
 assert.equal(same.status,422);
 assert.equal(db.raw.prepare("SELECT deve_trocar_senha FROM usuarios WHERE login='operador'").get().deve_trocar_senha,1);
 db.close();
});

test("login de usuário inexistente mantém erro genérico e não cria sessão",async()=>{
 const db=createD1TestAdapter();
 const response=await worker.fetch(request("/api/auth/login","POST",{
  login:"naoexiste",senha:"SenhaQualquer123!"
 }),{DB:db,...argonEnv});
 assert.equal(response.status,401);
 const body=await response.json();
 assert.equal(body.detail[0].msg,"Credenciais inválidas.");
 assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM sessoes").get().total,0);
 db.close();
});

test("limita tentativas por IP mesmo alternando nomes de usuário",async()=>{
 const db=createD1TestAdapter();
 const noMatchEnv={...argonEnv,ARGON_FETCH:async(_url,init)=>{
  const payload=JSON.parse(init.body);
  if(payload.operation==="verify")return Response.json({valid:false});
  return Response.json({hash:await hashPassword(payload.password)});
 }};
 for(let i=0;i<5;i++){
  const response=await worker.fetch(request("/api/auth/login","POST",{
   login:`usuario${i}`,senha:"SenhaQualquer123!"
  },{"CF-Connecting-IP":"198.51.100.42"}),{DB:db,...noMatchEnv});
  assert.equal(response.status,401);
 }
 const blocked=await worker.fetch(request("/api/auth/login","POST",{
  login:"outro-usuario",senha:"SenhaQualquer123!"
 },{"CF-Connecting-IP":"198.51.100.42"}),{DB:db,...noMatchEnv});
 assert.equal(blocked.status,429);
 db.close();
});
