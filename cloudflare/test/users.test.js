import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createUser,listUsers,getUser,updateUser,UserError } from "../src/db/users.js";
import { hashPassword,verifyPassword } from "../src/security/password.js";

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
    async run(...values){const result=statement.run(...values);return{meta:{changes:Number(result.changes)}};},
    bind(...values){return{
     first:async()=>statement.get(...values)??null,
     all:async()=>({results:statement.all(...values)}),
     run:async()=>{const result=statement.run(...values);return{meta:{changes:Number(result.changes)}};}
    };}
   };
  },
  async batch(statements){
   sqlite.exec("BEGIN");
   try{const results=[];for(const statement of statements){const result=await statement.run();results.push({meta:{changes:Number(result.meta?.changes??result.changes)}});}sqlite.exec("COMMIT");return results;}
   catch(error){sqlite.exec("ROLLBACK");throw error;}
  },
  close(){sqlite.close();},raw:sqlite
 };
}
function seedUser(db,login,role){
 const roleId=db.raw.prepare("SELECT id FROM papeis WHERE codigo=?").get(role).id;
 return Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)").run(login,"$argon2id$hash",roleId).lastInsertRowid);
}

test("cria usuário com login normalizado e hash Argon2id",async()=>{
 const db=createD1TestAdapter();
 const user=await createUser(db,{login:" Operador_01 ",senha:"SenhaForte123!",papel:"operador"},hashPassword);
 assert.equal(user.login,"operador_01");assert.equal(user.papel,"operador");assert.equal(user.ativo,true);
 assert.ok(user.permissoes.has("estoque:movimentar"));assert.ok(!user.permissoes.has("usuario:gerenciar"));
 const stored=db.raw.prepare("SELECT senha_hash FROM usuarios WHERE id=?").get(user.id).senha_hash;
 assert.ok(stored.startsWith("$argon2id$"));assert.equal(await verifyPassword("SenhaForte123!",stored),true);
 db.close();
});

test("rejeita login, senha fraca, papel e campos não permitidos",async()=>{
 const db=createD1TestAdapter();
 await assert.rejects(()=>createUser(db,{login:"x",senha:"Senha123!",papel:"operador"},hashPassword),e=>e instanceof UserError&&e.code==="invalid_login");
 await assert.rejects(()=>createUser(db,{login:"user01",senha:"somenteletras",papel:"operador"},hashPassword),e=>e instanceof UserError&&e.code==="weak_password");
 await assert.rejects(()=>createUser(db,{login:"user01",senha:"Senha123!",papel:"root"},hashPassword),e=>e instanceof UserError&&e.code==="invalid_body");
 await assert.rejects(()=>createUser(db,{login:"user01",senha:"Senha123!",papel:"operador",ativo:true},hashPassword),e=>e instanceof UserError&&e.code==="invalid_body");
 db.close();
});

test("lista usuários sem expor hash e retorna permissões",async()=>{
 const db=createD1TestAdapter();seedUser(db,"admin","administrador");seedUser(db,"operador","operador");
 const users=await listUsers(db);
 assert.equal(users.length,2);assert.ok(users[0].permissoes instanceof Set);
 assert.ok(users[0].permissoes.has("usuario:gerenciar"));
 assert.equal(Object.hasOwn(users[0],"senha_hash"),false);
 assert.equal((await getUser(db,999)),null);
 db.close();
});

test("impede desativar ou rebaixar o último administrador",async()=>{
 const db=createD1TestAdapter();const admin=seedUser(db,"admin","administrador");
 await assert.rejects(()=>updateUser(db,admin,{ativo:false},admin),e=>e instanceof UserError&&e.code==="last_admin");
 await assert.rejects(()=>updateUser(db,admin,{papel:"operador"},admin),e=>e instanceof UserError&&e.code==="self_role_change");
 assert.equal((await getUser(db,admin)).ativo,true);
 db.close();
});

test("revoga sessões ao desativar ou trocar papel",async()=>{
 const db=createD1TestAdapter();const admin=seedUser(db,"admin","administrador"),operator=seedUser(db,"operador","operador");
 const token="a".repeat(64);
 db.raw.prepare("INSERT INTO sessoes(usuario_id,token_hash,expira_em) VALUES (?,?,?)").run(operator,token,"2099-01-01T00:00:00.000Z");
 await updateUser(db,operator,{ativo:false},admin);
 const session=db.raw.prepare("SELECT revogada_em FROM sessoes WHERE token_hash=?").get(token);
 assert.notEqual(session.revogada_em,null);
 assert.equal((await getUser(db,operator)).ativo,false);
 db.close();
});

test("protege último administrador sob atualizações concorrentes sequenciais",async()=>{
 const db=createD1TestAdapter();const admin1=seedUser(db,"admin1","administrador"),admin2=seedUser(db,"admin2","administrador");
 await updateUser(db,admin2,{ativo:false},admin1);
 await assert.rejects(()=>updateUser(db,admin1,{ativo:false},admin1),e=>e instanceof UserError&&e.code==="last_admin");
 assert.equal((await getUser(db,admin1)).ativo,true);
 db.close();
});
