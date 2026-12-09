import { authenticate } from "../security/auth.js";
import {
  VehicleError, createVehicle, getVehicle, listVehicles, updateVehicle,
  deactivateVehicle, reactivateVehicle, vehicleHistory, getCompatibility,
  listProductCompatibilities, confirmCompatibility, deactivateCompatibility,
  compatibilityHistory
} from "../db/vehicles.js";

const VEHICLE_READ="veiculo:ler", VEHICLE_MANAGE="veiculo:gerenciar";
const COMPAT_READ="compatibilidade:ler", COMPAT_CONFIRM="compatibilidade:confirmar", COMPAT_REVOKE="compatibilidade:revogar";
function json(body,status=200){return Response.json(body,{status,headers:{"Cache-Control":"no-store"}});}
function fail(status,type,message,loc=["body"]){return json({detail:[{type,loc,msg:message}]},status);}
function id(value){if(!/^[1-9]\d{0,14}$/.test(value))return null;const n=Number(value);return Number.isSafeInteger(n)?n:null;}
async function requirePermission(request,env,permission){
  const auth=await authenticate(request,env);
  if(auth.response)return{response:auth.response};
  if(!auth.session.permissoes.has(permission))return{response:fail(403,"authorization_error","Acesso negado.",["permissions"])};
  return auth;
}
async function body(request){
  const length=Number(request.headers.get("content-length")||0);if(length>8192)return null;
  try{const data=await request.json();return data&&typeof data==="object"&&!Array.isArray(data)?data:null;}catch{return null;}
}
function mapError(error){
  const errors={
    invalid_body:[422,"Dados inválidos."],unknown_field:[422,"Campo não permitido."],
    search_too_long:[422,"Pesquisa longa demais; reduza o termo."],
    invalid_marca:[422,"Marca deve ter entre 2 e 120 caracteres."],
    invalid_modelo:[422,"Modelo deve ter entre 1 e 120 caracteres."],
    invalid_versao:[422,"Versão inválida."],invalid_years:[422,"Faixa de anos inválida."],
    duplicate_vehicle:[409,"Já existe veículo com esta identificação e faixa de anos."],
    invalid_reason:[422,"Motivo deve ter entre 3 e 500 caracteres."],
    already_inactive:[409,"Veículo já está inativo."],already_active:[409,"Veículo já está ativo."],
    invalid_confirmation:[422,"A confirmação explícita é obrigatória."],
    invalid_source:[422,"A fonte deve ter entre 3 e 500 caracteres."],
    invalid_observation:[422,"Observação inválida."],
    product_not_found:[404,"Produto não encontrado."],product_inactive:[422,"Produto inativo não aceita nova compatibilidade."],
    vehicle_not_found:[404,"Veículo não encontrado."],vehicle_inactive:[422,"Veículo inativo não aceita nova compatibilidade."],
    compatibility_duplicate:[409,"Já existe vínculo ativo entre este produto e este veículo."],
    compatibility_conflict:[409,"O produto ou veículo foi alterado durante a operação."],
    compatibility_inactive:[409,"Compatibilidade já está inativa."]
  };
  const [status,message]=errors[error.code]||[500,"Não foi possível concluir a operação."];
  return fail(status,"value_error",message);
}
export async function vehiclesRoute(request,env,pathname,url){
  const isVehiclePath=pathname==="/api/veiculos"||pathname.startsWith("/api/veiculos/");
  const isCompatibilityPath=pathname==="/api/compatibilidade"||pathname.startsWith("/api/compatibilidade/");
  if(!isVehiclePath&&!isCompatibilityPath)return null;
  if(!env.DB)return fail(503,"service_unavailable","Serviço indisponível.");
  try{
    if(pathname.startsWith("/api/veiculos")){
      const parts=pathname.split("/").filter(Boolean);
      if(parts.length===2||parts.length===3&&parts[2]===""){
        if(request.method==="GET"){
          const auth=await requirePermission(request,env,VEHICLE_READ);if(auth.response)return auth.response;
          const limit=Number(url.searchParams.get("limit")||20),offset=Number(url.searchParams.get("offset")||0);
          if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)return fail(422,"validation_error","Paginação inválida.",["query"]);
          return json(await listVehicles(env.DB,{marca:url.searchParams.get("marca"),modelo:url.searchParams.get("modelo"),incluir_inativos:url.searchParams.get("incluir_inativos")==="true",limit,offset}));
        }
        if(request.method==="POST"){
          const auth=await requirePermission(request,env,VEHICLE_MANAGE);if(auth.response)return auth.response;
          const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
          return json(await createVehicle(env.DB,data,auth.session.id),201);
        }
        return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      }
      const vehicleId=id(parts[2]||"");
      if(!vehicleId)return fail(422,"validation_error","Identificador inválido.",["path","veiculo_id"]);
      if(parts[3]==="historico"&&parts.length===4){
        if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
        const auth=await requirePermission(request,env,VEHICLE_READ);if(auth.response)return auth.response;
        if(!await getVehicle(env.DB,vehicleId))return fail(404,"not_found","Veículo não encontrado.",["path","veiculo_id"]);
        return json(await vehicleHistory(env.DB,vehicleId));
      }
      if(parts[3]==="reativar"&&parts.length===4){
        if(request.method!=="POST")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
        const auth=await requirePermission(request,env,VEHICLE_MANAGE);if(auth.response)return auth.response;
        const result=await reactivateVehicle(env.DB,vehicleId,auth.session.id);
        return result?json(result):fail(404,"not_found","Veículo não encontrado.",["path","veiculo_id"]);
      }
      if(parts.length!==3)return fail(404,"not_found","Rota não encontrada.");
      if(request.method==="GET"){
        const auth=await requirePermission(request,env,VEHICLE_READ);if(auth.response)return auth.response;
        const result=await getVehicle(env.DB,vehicleId);return result?json(result):fail(404,"not_found","Veículo não encontrado.",["path","veiculo_id"]);
      }
      if(request.method==="PUT"){
        const auth=await requirePermission(request,env,VEHICLE_MANAGE);if(auth.response)return auth.response;
        const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
        const result=await updateVehicle(env.DB,vehicleId,data,auth.session.id);
        return result?json(result):fail(404,"not_found","Veículo não encontrado.",["path","veiculo_id"]);
      }
      if(request.method==="DELETE"){
        const auth=await requirePermission(request,env,VEHICLE_MANAGE);if(auth.response)return auth.response;
        const data=await body(request);if(!data||Object.keys(data).length!==1||typeof data.motivo!=="string")return fail(422,"validation_error","Informe o motivo da desativação.");
        const result=await deactivateVehicle(env.DB,vehicleId,data.motivo,auth.session.id);
        return result?new Response(null,{status:204,headers:{"Cache-Control":"no-store"}}):fail(404,"not_found","Veículo não encontrado.",["path","veiculo_id"]);
      }
      return fail(405,"method_not_allowed","Método não permitido.",["method"]);
    }
    const parts=pathname.split("/").filter(Boolean);
    if(parts[1]==="compatibilidade"&&parts[2]==="produtos"&&parts.length===4){
      const productId=id(parts[3]||"");if(!productId)return fail(422,"validation_error","Identificador inválido.",["path","produto_id"]);
      if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,COMPAT_READ);if(auth.response)return auth.response;
      const items=await listProductCompatibilities(env.DB,productId);
      return items===null?fail(404,"not_found","Produto não encontrado.",["path","produto_id"]):json({itens:items});
    }
    if(parts[1]==="compatibilidade"&&parts[2]==="produtos"&&parts[4]==="veiculos"&&parts.length===6){
      const productId=id(parts[3]||""),vehicleId=id(parts[5]||"");
      if(!productId||!vehicleId)return fail(422,"validation_error","Identificador inválido.",["path"]);
      if(request.method!=="POST")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,COMPAT_CONFIRM);if(auth.response)return auth.response;
      const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
      return json(await confirmCompatibility(env.DB,productId,vehicleId,data,auth.session.id),201);
    }
    if(parts[1]==="compatibilidade"&&parts.length===4&&["desativar","historico"].includes(parts[3])){
      const compatId=id(parts[2]||"");if(!compatId)return fail(422,"validation_error","Identificador inválido.",["path","compatibilidade_id"]);
      if(parts[3]==="historico"){
        if(request.method!=="GET")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
        const auth=await requirePermission(request,env,COMPAT_READ);if(auth.response)return auth.response;
        if(!await getCompatibility(env.DB,compatId))return fail(404,"not_found","Compatibilidade não encontrada.",["path","compatibilidade_id"]);
        return json(await compatibilityHistory(env.DB,compatId));
      }
      if(request.method!=="POST")return fail(405,"method_not_allowed","Método não permitido.",["method"]);
      const auth=await requirePermission(request,env,COMPAT_REVOKE);if(auth.response)return auth.response;
      const data=await body(request);if(!data||Object.keys(data).length!==1||typeof data.motivo!=="string")return fail(422,"validation_error","Informe o motivo da revogação.");
      const result=await deactivateCompatibility(env.DB,compatId,data.motivo,auth.session.id);
      return result?json(result):fail(404,"not_found","Compatibilidade não encontrada.",["path","compatibilidade_id"]);
    }
    return fail(404,"not_found","Rota não encontrada.");
  }catch(error){if(error instanceof VehicleError)return mapError(error);return fail(500,"internal_error","Não foi possível concluir a operação.");}
}
