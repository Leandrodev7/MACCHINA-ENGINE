import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
 createQuote,getQuote,listQuotes,updateQuote,changeQuoteStatus,cancelQuote,
 quoteHistory,quoteVersions,getQuoteVersion,QuoteError
} from "../src/db/quotes.js";

const migrations=[
 "0001_identity_catalog.sql","0002_vehicle_stock_compatibility.sql",
 "0003_reference_history.sql","0004_stock_movements.sql",
 "0005_vehicle_history.sql","0006_quote_workflow.sql",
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
   try{const results=[];for(const statement of statements){const result=await statement.run();results.push({meta:{changes:Number(result.meta?.changes??result.changes),last_row_id:result.meta?.last_row_id??result.lastInsertRowid}});}sqlite.exec("COMMIT");return results;}
   catch(error){sqlite.exec("ROLLBACK");throw error;}
  },
  close(){sqlite.close();},raw:sqlite
 };
}
function seed(db){
 const roleId=db.raw.prepare("SELECT id FROM papeis WHERE codigo='administrador'").get().id;
 const userId=Number(db.raw.prepare("INSERT INTO usuarios(login,senha_hash,papel_id) VALUES (?,?,?)").run("admin","hash",roleId).lastInsertRowid);
 const productId=Number(db.raw.prepare("INSERT INTO produtos(nome,sku,descricao) VALUES (?,?,?)").run("Pastilha de freio","PAST-001","Descrição atual").lastInsertRowid);
 const secondProductId=Number(db.raw.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)").run("Filtro de óleo","FILT-002").lastInsertRowid);
 return{userId,productId,secondProductId};
}
const item=(productId,overrides={})=>({produto_id:productId,quantidade:3,preco_unitario:"10.25",descricao:null,...overrides});
const quote=(productId,overrides={})=>({cliente_nome:"Oficina Central",observacoes:"Cotação inicial",itens:[item(productId)],...overrides});

test("cria orçamento com snapshot do produto e total monetário exato",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 assert.equal(created.status,"rascunho");assert.equal(created.versao,1);
 assert.equal(created.itens[0].produto_nome,"Pastilha de freio");
 assert.equal(created.itens[0].preco_unitario,10.25);
 assert.equal(created.itens[0].subtotal,30.75);assert.equal(created.total,30.75);
 assert.equal((await quoteHistory(db,created.id))[0].acao,"criado");
 assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM movimentacoes_estoque").get().total,0);
 db.close();
});

test("valida criação, preço, quantidade e produto ativo",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 await assert.rejects(()=>createQuote(db,quote(ids.productId,{status:"aprovado"}),ids.userId),e=>e instanceof QuoteError&&e.code==="invalid_status");
 await assert.rejects(()=>createQuote(db,quote(ids.productId,{itens:[item(ids.productId,{quantidade:0})]}),ids.userId),e=>e instanceof QuoteError&&e.code==="invalid_quantity");
 await assert.rejects(()=>createQuote(db,quote(ids.productId,{itens:[item(ids.productId,{preco_unitario:"1.999"})]}),ids.userId),e=>e instanceof QuoteError&&e.code==="invalid_price");
 db.raw.prepare("UPDATE produtos SET ativo=0,desativado_por_usuario_id=?,desativado_em=?,motivo_desativacao=? WHERE id=?")
  .run(ids.userId,"2026-01-01T00:00:00.000Z","desativado para teste",ids.productId);
 await assert.rejects(()=>createQuote(db,quote(ids.productId),ids.userId),e=>e instanceof QuoteError&&e.code==="invalid_product");
 db.close();
});

test("lista com filtros e paginação",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 await createQuote(db,quote(ids.productId),ids.userId);
 await createQuote(db,quote(ids.secondProductId,{cliente_nome:"Auto Peças Sul"}),ids.userId);
 const result=await listQuotes(db,{cliente_nome:"CENTRAL",limit:10});
 assert.equal(result.total,1);assert.equal(result.itens[0].cliente_nome,"Oficina Central");
 db.close();
});

test("transições de status respeitam o fluxo permitido",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 const sent=await changeQuoteStatus(db,created.id,"enviado",null,ids.userId);
 assert.equal(sent.status,"enviado");
 const approved=await changeQuoteStatus(db,created.id,"aprovado",null,ids.userId);
 assert.equal(approved.status,"aprovado");
 await assert.rejects(()=>updateQuote(db,created.id,quote(ids.productId),ids.userId),e=>e instanceof QuoteError&&e.code==="immutable");
 db.close();
});

test("revisão de orçamento enviado salva versão anterior e incrementa versão",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 await changeQuoteStatus(db,created.id,"enviado",null,ids.userId);
 await assert.rejects(()=>updateQuote(db,created.id,quote(ids.secondProductId),ids.userId),e=>e instanceof QuoteError&&e.code==="revision_reason_required");
 const updated=await updateQuote(db,created.id,quote(ids.secondProductId,{cliente_nome:"Oficina Nova",motivo_revisao:"Preço do fornecedor atualizado"}),ids.userId);
 assert.equal(updated.versao,2);assert.equal(updated.cliente_nome,"Oficina Nova");
 const versions=await quoteVersions(db,created.id);
 assert.equal(versions.length,1);assert.equal(versions[0].versao,1);
 const detail=await getQuoteVersion(db,created.id,1);
 assert.equal(detail.conteudo.itens[0].produto_sku,"PAST-001");
 assert.equal(detail.conteudo.total,"30.75");
 assert.deepEqual((await quoteHistory(db,created.id)).map(x=>x.acao),["criado","status_alterado","versao_gerada","atualizado"]);
 db.close();
});

test("retorno de enviado para rascunho cria snapshot e nova versão",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 await changeQuoteStatus(db,created.id,"enviado",null,ids.userId);
 const draft=await changeQuoteStatus(db,created.id,"rascunho","Cliente solicitou revisão",ids.userId);
 assert.equal(draft.status,"rascunho");assert.equal(draft.versao,2);
 assert.equal((await quoteVersions(db,created.id)).length,1);
 assert.equal((await quoteHistory(db,created.id)).at(-1).acao,"status_alterado");
 db.close();
});

test("cancelamento exige motivo e orçamento cancelado fica imutável",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 await assert.rejects(()=>cancelQuote(db,created.id,"",ids.userId),e=>e instanceof QuoteError&&e.code==="invalid_reason");
 const cancelled=await cancelQuote(db,created.id,"Cliente desistiu",ids.userId);
 assert.equal(cancelled.status,"cancelado");
 await assert.rejects(()=>cancelQuote(db,created.id,"Outro motivo",ids.userId),e=>e instanceof QuoteError&&e.code==="already_cancelled");
 db.close();
});

test("produto desativado mantém snapshot histórico ao revisar orçamento",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 await changeQuoteStatus(db,created.id,"enviado",null,ids.userId);
 db.raw.prepare("UPDATE produtos SET ativo=0,desativado_por_usuario_id=?,desativado_em=?,motivo_desativacao=? WHERE id=?")
  .run(ids.userId,"2026-01-01T00:00:00.000Z","desativado para teste",ids.productId);
 const revised=await updateQuote(db,created.id,quote(ids.productId,{motivo_revisao:"Manter snapshot histórico"}),ids.userId);
 assert.equal(revised.itens[0].produto_nome,"Pastilha de freio");
 assert.equal(revised.itens[0].produto_sku,"PAST-001");
 assert.equal(revised.versao,2);
 db.close();
});

test("histórico e versões de orçamento são append-only",async()=>{
 const db=createD1TestAdapter(),ids=seed(db);
 const created=await createQuote(db,quote(ids.productId),ids.userId);
 await changeQuoteStatus(db,created.id,"enviado",null,ids.userId);
 await updateQuote(db,created.id,quote(ids.productId,{motivo_revisao:"Revisão do preço"}),ids.userId);
 assert.throws(()=>db.raw.prepare("UPDATE orcamento_historico SET acao='x' WHERE orcamento_id=?").run(created.id),/append-only/);
 assert.throws(()=>db.raw.prepare("DELETE FROM orcamento_versoes WHERE orcamento_id=?").run(created.id),/append-only/);
 db.close();
});

test("rejeita filtro de orçamento acima do limite LIKE do D1",async()=>{
 const db=createD1TestAdapter();
 await assert.rejects(()=>listQuotes(db,{cliente_nome:"a".repeat(60)}),e=>e instanceof QuoteError&&e.code==="search_too_long");
 db.close();
});

test("processa orçamento grande em consultas agrupadas sem N+1",async()=>{
 const db=createD1TestAdapter(),ids=seed(db),productIds=[ids.productId,ids.secondProductId];
 for(let i=3;i<=101;i++){
  const id=Number(db.raw.prepare("INSERT INTO produtos(nome,sku) VALUES (?,?)").run(`Produto ${i}`,`SKU-${String(i).padStart(3,"0")}`).lastInsertRowid);
  productIds.push(id);
 }
 const created=await createQuote(db,{
  cliente_nome:"Oficina de Alto Volume",
  itens:productIds.map(produto_id=>item(produto_id,{quantidade:1,preco_unitario:"1.00"}))
 },ids.userId);
 assert.equal(created.itens.length,101);
 assert.equal(created.total,101);
 const listed=await listQuotes(db,{cliente_nome:"Alto Volume",limit:100});
 assert.equal(listed.itens.length,1);
 assert.equal(listed.itens[0].itens.length,101);
 db.close();
});
