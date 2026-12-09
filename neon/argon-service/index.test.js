import test from "node:test";
import assert from "node:assert/strict";
import handler from "./index.js";

const KEY="test-argon-service-key-0123456789abcdef0123456789";
process.env.ARGON_API_KEY=KEY;
function request(body,authorization=`Bearer ${KEY}`){
 return new Request("https://argon.example/",{
  method:"POST",
  headers:{"Content-Type":"application/json","Authorization":authorization},
  body:JSON.stringify(body)
 });
}

test("rejeita chamadas sem chave de serviço",async()=>{
 const response=await handler.fetch(request({operation:"hash",password:"Senha123!"},"Bearer chave-errada"));
 assert.equal(response.status,401);
});

test("gera hash Argon2id no perfil compatível e verifica senha",async()=>{
 const response=await handler.fetch(request({operation:"hash",password:"SenhaForte123!"}));
 assert.equal(response.status,200);
 const {hash}=await response.json();
 assert.match(hash,/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
 const valid=await handler.fetch(request({operation:"verify",password:"SenhaForte123!",hash}));
 assert.deepEqual(await valid.json(),{valid:true});
 const invalid=await handler.fetch(request({operation:"verify",password:"SenhaErrada123!",hash}));
 assert.deepEqual(await invalid.json(),{valid:false});
});

test("rejeita corpo e operação fora do contrato",async()=>{
 const unknown=await handler.fetch(request({operation:"erase",password:"Senha123!"}));
 assert.equal(unknown.status,422);
 const extra=await handler.fetch(request({operation:"hash",password:"Senha123!",user_id:1}));
 assert.equal(extra.status,422);
 const short=await handler.fetch(request({operation:"hash",password:"x"}));
 assert.equal(short.status,200);
});
