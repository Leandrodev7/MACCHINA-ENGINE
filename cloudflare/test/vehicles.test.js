import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  createVehicle,getVehicle,listVehicles,updateVehicle,deactivateVehicle,
  reactivateVehicle,vehicleHistory,confirmCompatibility,
  listProductCompatibilities,getCompatibility,deactivateCompatibility,
  compatibilityHistory,VehicleError
} from "../src/db/vehicles.js";

const migrations=[
 "0001_identity_catalog.sql","0002_vehicle_stock_compatibility.sql",
 "0003_reference_history.sql","0004_stock_movements.sql","0005_vehicle_history.sql",
  "0007_password_change_required.sql",
].map(name=>readFileSync(fileURLToPath(new URL(`../migrations/${name}`,import.meta.url)),"utf8"));
function createD1TestAdapter(){
 const sqlite=new DatabaseSync(":memory:");sqlite.exec("PRAGMA foreign_keys=ON");sqlite.exec(migrations.join("\n"));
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
function seed(db){
 const roleId=db.raw.prepare("SELECT id FROM papeis WHERE codigo='administrador'").get().id;
 const userId=Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)").run("admin","hash",roleId).lastInsertRowid);
 const productId=Number(db.raw.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)").run("Pastilha","PAST-01").lastInsertRowid);
 return{userId,productId};
}
const vehicle=(overrides={})=>({marca:"Fiat",modelo:"Uno",versao:"Fire",ano_inicio:2010,ano_fim:2015,...overrides});

test("cria veículo e normaliza versão vazia",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createVehicle(db,vehicle({versao:"   "}),ids.userId);
 assert.equal(created.versao,null);assert.equal(created.ativo,true);
 assert.equal((await vehicleHistory(db,created.id))[0].acao,"criado");
 db.close();
});
test("valida campos e impede identificação duplicada",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 await assert.rejects(()=>createVehicle(db,vehicle({ano_inicio:2020,ano_fim:2010}),ids.userId),e=>e instanceof VehicleError&&e.code==="invalid_years");
 await createVehicle(db,vehicle(),ids.userId);
 await assert.rejects(()=>createVehicle(db,vehicle({marca:"FIAT",modelo:"UNO"}),ids.userId),e=>e instanceof VehicleError&&e.code==="duplicate_vehicle");
 db.close();
});
test("lista e atualiza veículo com histórico",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createVehicle(db,vehicle(),ids.userId);
 const updated=await updateVehicle(db,created.id,vehicle({modelo:"Uno Mille"}),ids.userId);
 assert.equal(updated.modelo,"Uno Mille");
 const list=await listVehicles(db,{modelo:"mille",limit:10});
 assert.equal(list.total,1);assert.equal(list.itens[0].id,created.id);
 assert.deepEqual((await vehicleHistory(db,created.id)).map(x=>x.acao),["criado","atualizado"]);
 db.close();
});
test("confirma compatibilidade somente com confirmação explícita",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),v=await createVehicle(db,vehicle(),ids.userId);
 await assert.rejects(()=>confirmCompatibility(db,ids.productId,v.id,{confirmado:false,fonte:"Catálogo oficial"},ids.userId),e=>e instanceof VehicleError&&e.code==="invalid_confirmation");
 const c=await confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Catálogo oficial",observacao:"Aplicação confirmada"},ids.userId);
 assert.equal(c.ativo,true);assert.equal(c.fonte,"Catálogo oficial");
 assert.equal((await listProductCompatibilities(db,ids.productId)).length,1);
 await assert.rejects(()=>confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Outra fonte"},ids.userId),e=>e instanceof VehicleError&&e.code==="compatibility_duplicate");
 db.close();
});
test("desativar veículo encerra vínculos e registra os dois históricos",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),v=await createVehicle(db,vehicle(),ids.userId);
 const c=await confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Catálogo oficial"},ids.userId);
 const inactive=await deactivateVehicle(db,v.id,"veículo fora de linha",ids.userId);
 assert.equal(inactive.ativo,false);
 assert.equal((await getCompatibility(db,c.id)).ativo,false);
 assert.deepEqual((await vehicleHistory(db,v.id)).map(x=>x.acao),["criado","desativado"]);
 assert.deepEqual((await compatibilityHistory(db,c.id)).map(x=>x.acao),["confirmada","desativada"]);
 assert.equal((await listProductCompatibilities(db,ids.productId)).length,0);
 db.close();
});
test("reativar veículo não restaura compatibilidade revogada",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),v=await createVehicle(db,vehicle(),ids.userId);
 const c=await confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Catálogo oficial"},ids.userId);
 await deactivateVehicle(db,v.id,"veículo fora de linha",ids.userId);
 const active=await reactivateVehicle(db,v.id,ids.userId);
 assert.equal(active.ativo,true);
 assert.equal((await getCompatibility(db,c.id)).ativo,false);
 assert.deepEqual((await vehicleHistory(db,v.id)).map(x=>x.acao),["criado","desativado","reativado"]);
 db.close();
});
test("revoga compatibilidade individual e impede segunda revogação",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),v=await createVehicle(db,vehicle(),ids.userId);
 const c=await confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Catálogo oficial"},ids.userId);
 const inactive=await deactivateCompatibility(db,c.id,"fonte deixou de ser válida",ids.userId);
 assert.equal(inactive.ativo,false);
 await assert.rejects(()=>deactivateCompatibility(db,c.id,"fonte deixou de ser válida",ids.userId),e=>e instanceof VehicleError&&e.code==="compatibility_inactive");
 db.close();
});
test("históricos de veículo e compatibilidade são append-only",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),v=await createVehicle(db,vehicle(),ids.userId);
 const c=await confirmCompatibility(db,ids.productId,v.id,{confirmado:true,fonte:"Catálogo oficial"},ids.userId);
 assert.throws(()=>db.raw.prepare("UPDATE veiculo_historico SET acao='x' WHERE veiculo_id=?").run(v.id),/append-only/);
 assert.throws(()=>db.raw.prepare("DELETE FROM compatibilidade_historico WHERE compatibilidade_id=?").run(c.id),/append-only/);
 db.close();
});

test("rejeita filtro de veículo acima do limite LIKE do D1",async()=>{
 const db=createD1TestAdapter();
 await assert.rejects(()=>listVehicles(db,{marca:"a".repeat(60)}),e=>e instanceof VehicleError&&e.code==="search_too_long");
 db.close();
});
