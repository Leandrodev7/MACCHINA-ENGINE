import { authenticate } from "../security/auth.js";
import { UserError,createUser,listUsers,getUser,updateUser } from "../db/users.js";
import { hashPasswordRemote,PasswordServiceError } from "../security/password-client.js";
const MANAGE="usuario:gerenciar";
function json(body,status=200){return Response.json(body,{status,headers:{"Cache-Control":"no-store"}});}
function userResponse(user){return user?{...user,permissoes:[...user.permissoes].sort()}:null;}
function fail(status,type,message,loc=["body"]){return json({detail:[{type,loc,msg:message}]},status);}
function id(value){if(!/^[1-9]\d{0,14}$/.test(value))return null;const n=Number(value);return Number.isSafeInteger(n)?n:null;}
async function permission(request,env){
 const auth=await authenticate(request,env);if(auth.response)return{response:auth.response};
 if(!auth.session.permissoes.has(MANAGE))return{response:fail(403,"authorization_error","Acesso negado.",["permissions"])};
 return auth;
}
async function body(request){
 const length=Number(request.headers.get("content-length")||0);if(length>8192)return null;
 try{const data=await request.json();return data&&typeof data==="object"&&!Array.isArray(data)?data:null;}catch{return null;}
}
function mapError(error){
 const map={
  invalid_body:[422,"Dados do usuário inválidos."],invalid_login:[422,"Login deve ter de 3 a 80 caracteres e usar letras minúsculas, números, ponto, hífen ou sublinhado."],
  weak_password:[422,"Senha deve ter de 8 a 128 caracteres, com letras, números e caractere especial."],
  invalid_role:[422,"Papel inválido."],duplicate_login:[409,"Usuário já existe."],
  invalid_update:[422,"Informe ativo ou papel."],self_role_change:[403,"Não é permitido alterar o próprio papel."],
  last_admin:[409,"Não é possível remover o último administrador ativo."],
  update_conflict:[409,"Usuário foi alterado durante a operação."]
 };
 const [status,message]=map[error.code]||[500,"Não foi possível concluir a operação."];
 return fail(status,"value_error",message);
}
export async function usersRoute(request,env,pathname){
 if(pathname!=="/api/usuarios"&&pathname!=="/api/usuarios/"){
  if(!/^\/api\/usuarios\/[^/]+$/.test(pathname))return null;
 }
 if(!env.DB)return fail(503,"service_unavailable","Serviço indisponível.");
 try{
  if(pathname==="/api/usuarios"||pathname==="/api/usuarios/"){
   const auth=await permission(request,env);if(auth.response)return auth.response;
   if(request.method==="GET")return json((await listUsers(env.DB)).map(userResponse));
   if(request.method==="POST"){
    const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
    return json(userResponse(await createUser(env.DB,data,password=>hashPasswordRemote(env,password))),201);
   }
   return fail(405,"method_not_allowed","Método não permitido.",["method"]);
  }
  const match=pathname.match(/^\/api\/usuarios\/([^/]+)$/);
  const userId=id(match?.[1]||"");
  if(!userId)return fail(422,"validation_error","Identificador inválido.",["path","usuario_id"]);
  const auth=await permission(request,env);if(auth.response)return auth.response;
  if(request.method==="GET"){
   const user=await getUser(env.DB,userId);
   if(!user)return fail(404,"not_found","Usuário não encontrado.",["path","usuario_id"]);
   return json(userResponse(user));
  }
  if(request.method==="PATCH"){
   const data=await body(request);if(!data)return fail(422,"validation_error","Corpo inválido.");
   const user=await updateUser(env.DB,userId,data,auth.session.id);
   return user?json(userResponse(user)):fail(404,"not_found","Usuário não encontrado.",["path","usuario_id"]);
  }
  return fail(405,"method_not_allowed","Método não permitido.",["method"]);
 }catch(error){if(error instanceof UserError)return mapError(error);if(error instanceof PasswordServiceError)return fail(503,"service_unavailable","Serviço de senha temporariamente indisponível.");return fail(500,"internal_error","Não foi possível concluir a operação.");}
}
