import { authenticate } from "../security/auth.js";
import {
  StockError, getStockBalance, registerMovement, listMovements,
  stockSummary, stockReconciliation
} from "../db/stock.js";

const READ = "estoque:ler";
const WRITE = "estoque:movimentar";
const AUDIT = "estoque:conferir";
function json(body,status=200,headers={}) {
  return Response.json(body,{status,headers:{"Cache-Control":"no-store",...headers}});
}
function fail(status,type,message,loc=["body"]) {
  return json({detail:[{type,loc,msg:message}]},status);
}
function positiveId(value) {
  if(!/^[1-9]\d{0,14}$/.test(value)) return null;
  const id=Number(value); return Number.isSafeInteger(id)?id:null;
}
async function requirePermission(request,env,permission) {
  const auth=await authenticate(request,env);
  if(auth.response) return {response:auth.response};
  if(!auth.session.permissoes.has(permission)) return {response:fail(403,"authorization_error","Acesso negado.",["permissions"])};
  return auth;
}
async function readBody(request) {
  const length=Number(request.headers.get("content-length")||0);
  if(length>8192) return null;
  try { const value=await request.json(); return value&&typeof value==="object"&&!Array.isArray(value)?value:null; }
  catch { return null; }
}
function mapError(error) {
  const errors={
    invalid_body:[422,"Dados da movimentação inválidos."],
    invalid_product:[422,"Produto inválido."],
    invalid_user:[422,"Usuário inválido."],
    invalid_type:[422,"Tipo de movimentação inválido."],
    invalid_quantity:[422,"Quantidade inválida para o tipo de movimentação."],
    invalid_reason:[422,"O motivo deve ter entre 3 e 500 caracteres."],
    invalid_key:[422,"A chave da operação deve ter entre 8 e 80 caracteres."],
    invalid_origin:[422,"Movimentação de origem inválida para este produto."],
    product_not_found:[404,"Produto não encontrado."],
    product_inactive:[422,"Produto inativo não aceita movimentação."],
    key_reused:[409,"Chave de operação já utilizada com dados diferentes."],
    insufficient_stock:[409,"Saldo insuficiente."],
    stock_overflow:[409,"O saldo resultante excede o limite suportado."],
    inventory_not_initial:[409,"Inventário só é aceito como primeira movimentação do produto."],
    movement_conflict:[409,"Não foi possível confirmar a movimentação. Tente novamente."]
  };
  const [status,message]=errors[error.code]||[500,"Não foi possível concluir a operação."];
  const field=error.code==="invalid_key"?"chave_operacao":
    error.code==="invalid_quantity"?"quantidade":
    error.code==="invalid_reason"?"motivo":
    error.code==="invalid_origin"?"movimentacao_origem_id":
    error.code==="invalid_product"?"produto_id":null;
  return fail(status,"value_error",message,field?["body",field]:["body"]);
}
export async function stockRoute(request,env,pathname,url) {
  if(!pathname.startsWith("/api/estoque")) return null;
  if(!env.DB) return fail(503,"service_unavailable","Serviço indisponível.");
  try {
    let match=pathname.match(/^\/api\/estoque\/produto\/([^/]+)$/);
    if(match) {
      if(request.method!=="GET") return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,READ); if(auth.response) return auth.response;
      const id=positiveId(match[1]); if(!id) return fail(422,"validation_error","Identificador inválido.",["path","produto_id"]);
      const result=await getStockBalance(env.DB,id);
      return result?json(result):fail(404,"not_found","Produto não encontrado.",["path","produto_id"]);
    }
    if(pathname==="/api/estoque/movimentacoes"&&request.method==="POST") {
      const auth=await requirePermission(request,env,WRITE); if(auth.response) return auth.response;
      const data=await readBody(request);
      if(!data) return fail(422,"validation_error","Corpo da requisição inválido.");
      const result=await registerMovement(env.DB,{...data,usuario_id:auth.session.id});
      return json(result.movimentacao,201,result.replay?{"Idempotent-Replay":"true"}:{});
    }
    if(pathname==="/api/estoque/movimentacoes"&&request.method==="GET") {
      const auth=await requirePermission(request,env,READ); if(auth.response) return auth.response;
      const limit=Number(url.searchParams.get("limit")||20),offset=Number(url.searchParams.get("offset")||0);
      if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0) return fail(422,"validation_error","Paginação inválida.",["query"]);
      const productRaw=url.searchParams.get("produto_id"),userRaw=url.searchParams.get("usuario_id");
      const productId=productRaw===null?null:positiveId(productRaw),userId=userRaw===null?null:positiveId(userRaw);
      if((productRaw!==null&&!productId)||(userRaw!==null&&!userId)) return fail(422,"validation_error","Filtro de identificador inválido.",["query"]);
      const type=url.searchParams.get("tipo");
      if(type!==null&&!["entrada","saida","ajuste","inventario"].includes(type)) return fail(422,"validation_error","Tipo de movimentação inválido.",["query","tipo"]);
      const from=url.searchParams.get("criado_de"),to=url.searchParams.get("criado_ate");
      if((from!==null&&Number.isNaN(Date.parse(from)))||(to!==null&&Number.isNaN(Date.parse(to)))) return fail(422,"validation_error","Intervalo de datas inválido.",["query"]);
      return json(await listMovements(env.DB,{produto_id:productId,usuario_id:userId,tipo,criado_de:from?new Date(from).toISOString():null,criado_ate:to?new Date(to).toISOString():null,limit,offset}));
    }
    if(pathname==="/api/estoque/resumo") {
      if(request.method!=="GET") return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,READ); if(auth.response) return auth.response;
      return json(await stockSummary(env.DB));
    }
    match=pathname.match(/^\/api\/estoque\/produto\/([^/]+)\/conferencia$/);
    if(match) {
      if(request.method!=="GET") return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,AUDIT); if(auth.response) return auth.response;
      const id=positiveId(match[1]); if(!id) return fail(422,"validation_error","Identificador inválido.",["path","produto_id"]);
      const result=await stockReconciliation(env.DB,id);
      return result?json(result):fail(404,"not_found","Produto não encontrado.",["path","produto_id"]);
    }
    return fail(404,"not_found","Rota não encontrada.");
  } catch(error) {
    if(error instanceof StockError) return mapError(error);
    return fail(500,"internal_error","Não foi possível concluir a operação.");
  }
}
