import { authenticate } from "../security/auth.js";
import {
 QuoteError,createQuote,getQuote,listQuotes,updateQuote,changeQuoteStatus,
 cancelQuote,quoteHistory,quoteVersions,getQuoteVersion
} from "../db/quotes.js";
const READ="orcamento:ler",MANAGE="orcamento:gerenciar";
function json(body,status=200){return Response.json(body,{status,headers:{"Cache-Control":"no-store"}});}
function fail(status,type,message,loc=["body"]){return json({detail:[{type,loc,msg:message}]},status);}
function id(value){if(!/^[1-9]\d{0,14}$/.test(value))return null;const n=Number(value);return Number.isSafeInteger(n)?n:null;}
async function requirePermission(request,env,permission){
 const auth=await authenticate(request,env);if(auth.response)return{response:auth.response};
 if(!auth.session.permissoes.has(permission))return{response:fail(403,"authorization_error","Acesso negado.",["permissions"])};
 return auth;
}
async function body(request){
 const length=Number(request.headers.get("content-length")||0);if(length>65536)return null;
 try{const data=await request.json();return data&&typeof data==="object"&&!Array.isArray(data)?data:null;}catch{return null;}
}
function mapError(error){
 const map={
  invalid_body:[422,"Corpo do orçamento inválido."],invalid_customer:[422,"Nome do cliente deve ter entre 2 e 150 caracteres."],
  search_too_long:[422,"Pesquisa longa demais; reduza o termo."],
  invalid_observations:[422,"Observações inválidas."],invalid_status:[422,"Status inválido. Na criação, use rascunho."],
  invalid_items:[422,"O orçamento deve conter de 1 a 200 itens."],invalid_item:[422,"Item inválido."],
  invalid_product:[422,"Produto inexistente ou inativo."],invalid_quantity:[422,"Quantidade deve estar entre 1 e 1.000.000."],
  invalid_price:[422,"Preço unitário inválido. Use até duas casas decimais."],
  invalid_description:[422,"Descrição do item inválida."],invalid_revision_reason:[422,"Motivo da revisão deve ter entre 3 e 500 caracteres."],
  invalid_reason:[422,"Motivo deve ter entre 3 e 500 caracteres."],
  immutable:[409,"Orçamento aprovado ou cancelado não pode ser editado."],
  direct_status_change:[422,"Alteração direta de status não é permitida; use a transição de status."],
  revision_reason_required:[422,"Orçamento enviado exige motivo de revisão."],
  reason_required:[422,"A transição exige justificativa."],
  invalid_transition:[409,"Transição de status inválida."],
  already_cancelled:[409,"Orçamento já está cancelado."],
  write_conflict:[409,"Orçamento foi alterado durante a operação. Recarregue e tente novamente."]
 };
 const [status,message]=map[error.code]||[500,"Não foi possível concluir a operação."];
 const loc=error.code==="invalid_product"&&Number.isSafeInteger(error.index)?["body","itens",error.index,"produto_id"]:["body"];
 return fail(status,"value_error",message,loc);
}
export async function quotesRoute(request,env,pathname,url){
 const collection=pathname==="/api/orcamentos"||pathname==="/api/orcamentos/";
 if(!collection&&!pathname.startsWith("/api/orcamentos/"))return null;
 if(!env.DB)return fail(503,"service_unavailable","Serviço indisponível.");
 try{
  if(collection){
   if(request.method==="GET"){
    const auth=await requirePermission(request,env,READ);if(auth.response)return auth.response;
    const limit=Number(url.searchParams.get("limit")||20),offset=Number(url.searchParams.get("offset")||0);
    if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)return fail(422,"validation_error","Paginação inválida.",["query"]);
    const status=url.searchParams.get("status"),cliente_nome=url.searchParams.get("cliente_nome");
    if(status!==null&&!["rascunho","enviado","aprovado","cancelado"].includes(status))return fail(422,"validation_error","Status inválido.",["query","status"]);
    return json(await listQuotes(env.DB,{status,cliente_nome,limit,offset}));
   }
   if(request.method==="POST"){
    const auth=await requirePermission(request,env,MANAGE);if(auth.response)return auth.response;
    const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
    return json(await createQuote(env.DB,data,auth.session.id),201);
   }
   return fail(405,"method_not_allowed","Método não permitido.",["method"]);
  }
  const parts=pathname.split("/").filter(Boolean);
  const quoteId=id(parts[2]||"");
  if(!quoteId)return fail(422,"validation_error","Identificador inválido.",["path","orcamento_id"]);
  if(parts.length===4&&parts[3]==="historico"){
   if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
   const auth=await requirePermission(request,env,READ);if(auth.response)return auth.response;
   if(!await getQuote(env.DB,quoteId))return fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
   return json(await quoteHistory(env.DB,quoteId));
  }
  if(parts.length===4&&parts[3]==="versoes"){
   if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
   const auth=await requirePermission(request,env,READ);if(auth.response)return auth.response;
   if(!await getQuote(env.DB,quoteId))return fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
   return json(await quoteVersions(env.DB,quoteId));
  }
  if(parts.length===5&&parts[3]==="versoes"){
   if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
   const auth=await requirePermission(request,env,READ);if(auth.response)return auth.response;
   const version=id(parts[4]);if(!version)return fail(422,"validation_error","Versão inválida.",["path","versao"]);
   if(!await getQuote(env.DB,quoteId))return fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
   const result=await getQuoteVersion(env.DB,quoteId,version);
   return result?json(result):fail(404,"not_found","Versão não encontrada.",["path","versao"]);
  }
  if(parts.length===4&&parts[3]==="status"){
   if(request.method!=="PATCH")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
   const auth=await requirePermission(request,env,MANAGE);if(auth.response)return auth.response;
   const data=await body(request);
   if(!data||Object.keys(data).some(k=>!["status","motivo"].includes(k))||!["rascunho","enviado","aprovado"].includes(data.status)||(data.motivo!=null&&typeof data.motivo!=="string"))return fail(422,"validation_error","Dados da transição inválidos.");
   const result=await changeQuoteStatus(env.DB,quoteId,data.status,data.motivo,auth.session.id);
   return result?json(result):fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
  }
  if(parts.length!==3)return fail(404,"not_found","Rota não encontrada.");
  if(request.method==="GET"){
   const auth=await requirePermission(request,env,READ);if(auth.response)return auth.response;
   const result=await getQuote(env.DB,quoteId);
   return result?json(result):fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
  }
  if(request.method==="PUT"){
   const auth=await requirePermission(request,env,MANAGE);if(auth.response)return auth.response;
   const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
   const result=await updateQuote(env.DB,quoteId,data,auth.session.id);
   return result?json(result):fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
  }
  if(request.method==="DELETE"){
   const auth=await requirePermission(request,env,MANAGE);if(auth.response)return auth.response;
   const data=await body(request);if(!data||Object.keys(data).length!==1||typeof data.motivo!=="string")return fail(422,"validation_error","Informe o motivo do cancelamento.");
   const result=await cancelQuote(env.DB,quoteId,data.motivo,auth.session.id);
   return result?new Response(null,{status:204,headers:{"Cache-Control":"no-store"}}):fail(404,"not_found","Orçamento não encontrado.",["path","orcamento_id"]);
  }
  return fail(405,"method_not_allowed","Método não permitido.",["method"]);
 }catch(error){if(error instanceof QuoteError)return mapError(error);return fail(500,"internal_error","Não foi possível concluir a operação.");}
}
