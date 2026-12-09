const STATUSES=new Set(["rascunho","enviado","aprovado","cancelado"]);
const FINAL=new Set(["aprovado","cancelado"]);
const TRANSITIONS={
 rascunho:new Set(["enviado","cancelado"]),
 enviado:new Set(["aprovado","rascunho","cancelado"]),
 aprovado:new Set(),cancelado:new Set()
};
export class QuoteError extends Error{
 constructor(code,index=null){super(code);this.name="QuoteError";this.code=code;this.index=index;}
}
function nowIso(){return new Date().toISOString();}
function normalizeText(value,min,max,code){
 if(typeof value!=="string")throw new QuoteError(code);
 const text=value.trim();if(text.length<min||text.length>max)throw new QuoteError(code);return text;
}
function optionalText(value,max,code){
 if(value==null)return null;if(typeof value!=="string")throw new QuoteError(code);
 const text=value.trim();if(text.length>max)throw new QuoteError(code);return text||null;
}
function moneyCents(value){
 if(typeof value!=="number"&&typeof value!=="string")throw new QuoteError("invalid_price");
 if(typeof value==="number"&&!Number.isFinite(value))throw new QuoteError("invalid_price");
 const text=String(value).trim();
 if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(text))throw new QuoteError("invalid_price");
 const [whole,decimal=""]=text.split(".");
 const cents=BigInt(whole)*100n+BigInt((decimal+"00").slice(0,2));
 if(cents>999999999n)throw new QuoteError("invalid_price");
 return cents;
}
function moneyText(cents){
 const value=BigInt(cents),whole=value/100n,decimal=(value%100n).toString().padStart(2,"0");
 return `${whole}.${decimal}`;
}
function moneyNumber(cents){return Number(cents)/100;}
function validateItem(item,index){
 if(!item||typeof item!=="object"||Array.isArray(item)||
   Object.keys(item).some(k=>!["produto_id","quantidade","preco_unitario","descricao"].includes(k)))
   throw new QuoteError("invalid_item",index);
 if(!Number.isSafeInteger(item.produto_id)||item.produto_id<=0)throw new QuoteError("invalid_product",index);
 if(!Number.isSafeInteger(item.quantidade)||item.quantidade<1||item.quantidade>1000000)throw new QuoteError("invalid_quantity",index);
 const price=moneyCents(item.preco_unitario);
 const description=optionalText(item.descricao,2000,"invalid_description");
 return{produto_id:item.produto_id,quantidade:item.quantidade,preco_centavos:price,descricao:description,subtotal_centavos:price*BigInt(item.quantidade)};
}
function validateQuote(input,mode){
 if(!input||typeof input!=="object"||Array.isArray(input))throw new QuoteError("invalid_body");
 const allowed=mode==="create"
  ?new Set(["cliente_nome","observacoes","status","itens"])
  :new Set(["cliente_nome","observacoes","status","itens","motivo_revisao"]);
 if(Object.keys(input).some(k=>!allowed.has(k)))throw new QuoteError("invalid_body");
 const cliente_nome=normalizeText(input.cliente_nome,2,150,"invalid_customer");
 const observacoes=optionalText(input.observacoes,2000,"invalid_observations");
 const status=Object.hasOwn(input,"status")?input.status:(mode==="create"?"rascunho":null);
 if(status!==null&&!STATUSES.has(status))throw new QuoteError("invalid_status");
 if(mode==="create"&&status!=="rascunho")throw new QuoteError("invalid_status");
 if(!Array.isArray(input.itens)||input.itens.length<1||input.itens.length>200)throw new QuoteError("invalid_items");
 const itens=input.itens.map(validateItem);
 const motivo_revisao=mode==="update"?optionalText(input.motivo_revisao,500,"invalid_revision_reason"):null;
 if(mode==="update"&&input.motivo_revisao!=null&&motivo_revisao&&motivo_revisao.length<3)throw new QuoteError("invalid_revision_reason");
 return{cliente_nome,observacoes,status,itens,motivo_revisao};
}
async function resolveItems(db,items,previousItems=[]){
 const used=new Set(),resolved=[];
 const ids=[...new Set(items.map(item=>item.produto_id))];
 const productRows=[];
 for(let offset=0;offset<ids.length;offset+=100){
  const chunk=ids.slice(offset,offset+100);
  const placeholders=chunk.map((_,i)=>`?${i+1}`).join(",");
  const result=await db.prepare(`SELECT id,nome,sku,descricao,ativo FROM produtos WHERE id IN (${placeholders})`).bind(...chunk).all();
  productRows.push(...(result.results||[]));
 }
 const products=new Map(productRows.map(row=>[row.id,row]));
 for(let index=0;index<items.length;index++){
  const item=items[index];
  let historical=null;
  if(index<previousItems.length&&!used.has(index)&&previousItems[index].produto_id===item.produto_id){
   historical=previousItems[index];used.add(index);
  }else{
   const pos=previousItems.findIndex((old,i)=>!used.has(i)&&old.produto_id===item.produto_id);
   if(pos>=0){historical=previousItems[pos];used.add(pos);}
  }
  const product=products.get(item.produto_id);
  if(!product||product.ativo!==1){
   if(!historical)throw new QuoteError("invalid_product",index);
   resolved.push({...item,produto_nome:historical.produto_nome,produto_sku:historical.produto_sku,descricao:item.descricao??historical.descricao});
  }else{
   resolved.push({...item,produto_nome:product.nome,produto_sku:product.sku,descricao:item.descricao??product.descricao});
  }
 }
 return resolved;
}
function shapeItem(row){
 return{
  id:row.id,produto_id:row.produto_id,produto_nome:row.produto_nome,produto_sku:row.produto_sku,
  descricao:row.descricao,quantidade:row.quantidade,
  preco_unitario:moneyNumber(row.preco_unitario_centavos),
  subtotal:moneyNumber(row.subtotal_centavos),
  _preco_centavos:row.preco_unitario_centavos,_subtotal_centavos:row.subtotal_centavos
 };
}
function publicQuote(row,items){
 const total=items.reduce((sum,item)=>sum+BigInt(item._subtotal_centavos),0n);
 return{
  id:row.id,cliente_nome:row.cliente_nome,observacoes:row.observacoes,status:row.status,
  versao:row.versao,usuario_id:row.usuario_id,criado_em:row.criado_em,atualizado_em:row.atualizado_em,
  itens:items.map(({_preco_centavos,_subtotal_centavos,...item})=>item),
  total:moneyNumber(total)
 };
}
export async function getQuote(db,id){
 const row=await db.prepare("SELECT id,cliente_nome,observacoes,status,versao,usuario_id,criado_em,atualizado_em FROM orcamentos WHERE id=?1").bind(id).first();
 if(!row)return null;
 const result=await db.prepare("SELECT id,produto_id,produto_nome,produto_sku,descricao,quantidade,preco_unitario_centavos,subtotal_centavos FROM orcamento_itens WHERE orcamento_id=?1 ORDER BY id ASC").bind(id).all();
 return publicQuote(row,(result.results||[]).map(shapeItem));
}
export async function listQuotes(db,{status=null,cliente_nome=null,limit=20,offset=0}={}){
 const conditions=[],values=[];
 if(status){values.push(status);conditions.push(`status=?${values.length}`);}
 if(typeof cliente_nome==="string"&&cliente_nome.trim()){
  const pattern=`%${cliente_nome.trim().replace(/[\\\\%_]/g,c=>`\\\\${c}`)}%`;
  if(new TextEncoder().encode(pattern).length>50)throw new QuoteError("search_too_long");
  values.push(pattern);
  conditions.push(`cliente_nome LIKE ?${values.length} ESCAPE '\\\\'`);
 }
 const where=conditions.length?`WHERE ${conditions.join(" AND ")}`:"";
 const safeLimit=Number.isSafeInteger(limit)?Math.min(100,Math.max(1,limit)):20;
 const safeOffset=Number.isSafeInteger(offset)?Math.max(0,offset):0;
 const [rows,total]=await Promise.all([
  db.prepare(`SELECT id,cliente_nome,observacoes,status,versao,usuario_id,criado_em,atualizado_em
   FROM orcamentos ${where} ORDER BY id DESC LIMIT ?${values.length+1} OFFSET ?${values.length+2}`).bind(...values,safeLimit,safeOffset).all(),
  db.prepare(`SELECT COUNT(*) AS total FROM orcamentos ${where}`).bind(...values).first()
 ]);
 const quoteRows=rows.results||[];
 if(!quoteRows.length)return{itens:[],total:total.total,limit:safeLimit,offset:safeOffset};
 const ids=quoteRows.map(row=>row.id);
 const placeholders=ids.map((_,i)=>`?${i+1}`).join(",");
 const itemRows=await db.prepare(`SELECT id,orcamento_id,produto_id,produto_nome,produto_sku,descricao,quantidade,
  preco_unitario_centavos,subtotal_centavos FROM orcamento_itens
  WHERE orcamento_id IN (${placeholders}) ORDER BY orcamento_id ASC,id ASC`).bind(...ids).all();
 const grouped=new Map(ids.map(id=>[id,[]]));
 for(const row of itemRows.results||[])grouped.get(row.orcamento_id)?.push(shapeItem(row));
 return{
  itens:quoteRows.map(row=>publicQuote(row,grouped.get(row.id)||[])),
  total:total.total,limit:safeLimit,offset:safeOffset
 };
}
function snapshot(quote){
 return{
  cliente_nome:quote.cliente_nome,observacoes:quote.observacoes,status:quote.status,versao:quote.versao,
  itens:quote.itens.map(item=>({
   produto_id:item.produto_id,produto_nome:item.produto_nome,produto_sku:item.produto_sku,
   descricao:item.descricao,quantidade:item.quantidade,
   preco_unitario:moneyText(BigInt(Math.round(Number(item.preco_unitario)*100))),
   subtotal:moneyText(BigInt(Math.round(Number(item.subtotal)*100)))
  })),
  total:moneyText(quote.itens.reduce((sum,item)=>sum+BigInt(Math.round(Number(item.subtotal)*100)),0n))
 };
}
function itemInsert(db,quoteId,item,guard=true){
 const where=guard?" WHERE changes()=1":"";
 return db.prepare(`
  INSERT INTO orcamento_itens(orcamento_id,produto_id,produto_nome,produto_sku,descricao,quantidade,preco_unitario_centavos,subtotal_centavos)
  SELECT ?1,?2,?3,?4,?5,?6,?7,?8${where}
 `).bind(quoteId,item.produto_id,item.produto_nome,item.produto_sku,item.descricao,item.quantidade,Number(item.preco_centavos),Number(item.subtotal_centavos));
}
export async function createQuote(db,input,userId){
 const data=validateQuote(input,"create");
 const items=await resolveItems(db,data.itens);
 const stamp=nowIso(),creationKey=crypto.randomUUID();
 const statements=[
  db.prepare(`INSERT INTO orcamentos(chave_criacao,cliente_nome,observacoes,status,versao,usuario_id,criado_em,atualizado_em)
   VALUES(?1,?2,?3,'rascunho',1,?4,?5,?5)`).bind(creationKey,data.cliente_nome,data.observacoes,userId,stamp)
 ];
 for(const item of items){
  statements.push(db.prepare(`
   INSERT INTO orcamento_itens(orcamento_id,produto_id,produto_nome,produto_sku,descricao,quantidade,preco_unitario_centavos,subtotal_centavos)
   SELECT id,?1,?2,?3,?4,?5,?6,?7 FROM orcamentos WHERE chave_criacao=?8 AND changes()=1
  `).bind(item.produto_id,item.produto_nome,item.produto_sku,item.descricao,item.quantidade,Number(item.preco_centavos),Number(item.subtotal_centavos),creationKey));
 }
 statements.push(db.prepare(`
  INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em)
  SELECT id,'criado',1,?1,?2 FROM orcamentos WHERE chave_criacao=?3 AND changes()=1
 `).bind(userId,stamp,creationKey));
 try{
  await db.batch(statements);
 }catch(error){
  if(/produto_inexistente_ou_inativo|FOREIGN KEY constraint failed/i.test(String(error?.message||"")))throw new QuoteError("invalid_product");
  throw error;
 }
 const row=await db.prepare("SELECT id FROM orcamentos WHERE chave_criacao=?1").bind(creationKey).first();
 if(!row)throw new QuoteError("create_failed");
 return getQuote(db,row.id);
}
function transition(current,next,reason){
 if(FINAL.has(current))throw new QuoteError("immutable");
 if(!TRANSITIONS[current]?.has(next))throw new QuoteError("invalid_transition");
 if(["rascunho","cancelado"].includes(next)&&!reason)throw new QuoteError("reason_required");
}
export async function updateQuote(db,id,input,userId){
 const data=validateQuote(input,"update");
 const current=await getQuote(db,id);if(!current)return null;
 if(FINAL.has(current.status))throw new QuoteError("immutable");
 if(data.status!==null&&data.status!==current.status)throw new QuoteError("direct_status_change");
 if(current.status==="enviado"&&!data.motivo_revisao)throw new QuoteError("revision_reason_required");
 const items=await resolveItems(db,data.itens,current.itens);
 const stamp=nowIso(),sent=current.status==="enviado",nextVersion=sent?current.versao+1:current.versao;
 const oldIds=current.itens.map(item=>item.id);
 const statements=[
  db.prepare(`UPDATE orcamentos SET cliente_nome=?1,observacoes=?2,versao=?3,atualizado_em=?4
   WHERE id=?5 AND status=?6 AND versao=?7`).bind(data.cliente_nome,data.observacoes,nextVersion,stamp,id,current.status,current.versao)
 ];
 if(sent){
  statements.push(db.prepare(`INSERT INTO orcamento_versoes(orcamento_id,versao,status,usuario_id,criado_em,motivo,conteudo)
   SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE changes()=1`)
   .bind(id,current.versao,current.status,userId,stamp,data.motivo_revisao,JSON.stringify(snapshot(current))));
  statements.push(db.prepare(`INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em,observacao)
   SELECT ?1,'versao_gerada',?2,?3,?4,?5 WHERE changes()=1`).bind(id,current.versao,userId,stamp,data.motivo_revisao));
 }else{
  statements.push(db.prepare("UPDATE orcamentos SET atualizado_em=atualizado_em WHERE id=?1 AND changes()=1").bind(id));
  statements.push(db.prepare("UPDATE orcamentos SET atualizado_em=atualizado_em WHERE id=?1 AND changes()=1").bind(id));
 }
 statements.push(db.prepare(`INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em)
  SELECT ?1,'atualizado',?2,?3,?4 WHERE changes()=1`).bind(id,nextVersion,userId,stamp));
 for(const item of items)statements.push(itemInsert(db,id,item));
 statements.push(db.prepare(`DELETE FROM orcamento_itens WHERE id IN (${oldIds.map(()=>"?").join(",")}) AND changes()=1`).bind(...oldIds));
 const result=await db.batch(statements);
 if(Number(result[0]?.meta?.changes||0)!==1){
  const latest=await getQuote(db,id);if(!latest)return null;
  throw new QuoteError("write_conflict");
 }
 return getQuote(db,id);
}
export async function changeQuoteStatus(db,id,nextStatus,reason,userId){
 if(!["rascunho","enviado","aprovado"].includes(nextStatus))throw new QuoteError("invalid_status");
 const current=await getQuote(db,id);if(!current)return null;
 const normalized=reason==null?null:optionalText(reason,500,"invalid_reason");
 if(normalized&&normalized.length<3)throw new QuoteError("invalid_reason");
 transition(current.status,nextStatus,normalized);
 const toDraft=nextStatus==="rascunho",stamp=nowIso(),nextVersion=toDraft?current.versao+1:current.versao;
 const statements=[
  db.prepare("UPDATE orcamentos SET status=?1,versao=?2,atualizado_em=?3 WHERE id=?4 AND status=?5 AND versao=?6")
   .bind(nextStatus,nextVersion,stamp,id,current.status,current.versao)
 ];
 if(toDraft){
  statements.push(db.prepare(`INSERT INTO orcamento_versoes(orcamento_id,versao,status,usuario_id,criado_em,motivo,conteudo)
   SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE changes()=1`)
   .bind(id,current.versao,current.status,userId,stamp,normalized,JSON.stringify(snapshot(current))));
  statements.push(db.prepare(`INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em,observacao)
   SELECT ?1,'versao_gerada',?2,?3,?4,?5 WHERE changes()=1`).bind(id,current.versao,userId,stamp,normalized));
 }else{
  statements.push(db.prepare("UPDATE orcamentos SET atualizado_em=atualizado_em WHERE id=?1 AND changes()=1").bind(id));
  statements.push(db.prepare("UPDATE orcamentos SET atualizado_em=atualizado_em WHERE id=?1 AND changes()=1").bind(id));
 }
 statements.push(db.prepare(`INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em,observacao)
  SELECT ?1,'status_alterado',?2,?3,?4,?5 WHERE changes()=1`).bind(id,nextVersion,userId,stamp,normalized));
 const result=await db.batch(statements);
 if(Number(result[0]?.meta?.changes||0)!==1){
  const latest=await getQuote(db,id);if(!latest)return null;throw new QuoteError("write_conflict");
 }
 return getQuote(db,id);
}
export async function cancelQuote(db,id,reason,userId){
 const normalized=normalizeText(reason,3,500,"invalid_reason");
 const current=await getQuote(db,id);if(!current)return null;
 if(current.status==="cancelado")throw new QuoteError("already_cancelled");
 transition(current.status,"cancelado",normalized);
 const stamp=nowIso();
 const result=await db.batch([
  db.prepare("UPDATE orcamentos SET status='cancelado',atualizado_em=?1 WHERE id=?2 AND status=?3 AND versao=?4")
   .bind(stamp,id,current.status,current.versao),
  db.prepare(`INSERT INTO orcamento_historico(orcamento_id,acao,versao,usuario_id,criado_em,observacao)
   SELECT ?1,'cancelado',?2,?3,?4,?5 WHERE changes()=1`).bind(id,current.versao,userId,stamp,normalized)
 ]);
 if(Number(result[0]?.meta?.changes||0)!==1){
  const latest=await getQuote(db,id);if(!latest)return null;throw new QuoteError("write_conflict");
 }
 return getQuote(db,id);
}
export async function quoteHistory(db,id){
 const result=await db.prepare("SELECT id,orcamento_id,acao,versao,usuario_id,criado_em,observacao FROM orcamento_historico WHERE orcamento_id=?1 ORDER BY id ASC").bind(id).all();
 return result.results||[];
}
export async function quoteVersions(db,id){
 const result=await db.prepare("SELECT id,orcamento_id,versao,status,usuario_id,criado_em,motivo FROM orcamento_versoes WHERE orcamento_id=?1 ORDER BY versao ASC").bind(id).all();
 return result.results||[];
}
export async function getQuoteVersion(db,id,version){
 const row=await db.prepare("SELECT id,orcamento_id,versao,status,usuario_id,criado_em,motivo,conteudo FROM orcamento_versoes WHERE orcamento_id=?1 AND versao=?2").bind(id,version).first();
 if(!row)return null;
 return{...row,conteudo:JSON.parse(row.conteudo)};
}
