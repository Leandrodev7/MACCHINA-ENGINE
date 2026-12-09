import { hashPassword } from "../security/password.js";

export class UserError extends Error {
  constructor(code){super(code);this.name="UserError";this.code=code;}
}
function normalizeLogin(value){
  if(typeof value!=="string")throw new UserError("invalid_login");
  const login=value.trim().toLowerCase();
  if(login.length<3||login.length>80||!/^[a-z0-9_.-]+$/.test(login))throw new UserError("invalid_login");
  return login;
}
function validatePassword(value){
  if(typeof value!=="string"||value.length<8||value.length>128||
    !/\p{L}/u.test(value)||!/\p{N}/u.test(value)||!/[\p{L}\p{N}]/u.test(value)||
    !/[^\p{L}\p{N}]/u.test(value))throw new UserError("weak_password");
  return value;
}
function shape(row,permissions=[]){
  return row?{id:row.id,login:row.login,ativo:row.ativo===1,papel:row.papel,permissoes:new Set(permissions)}:null;
}
async function permissionsFor(db,userId){
  const result=await db.prepare(`
    SELECT q.codigo FROM usuarios u
    JOIN papel_permissao pp ON pp.papel_id=u.papel_id
    JOIN permissoes q ON q.id=pp.permissao_id
    WHERE u.id=?1 ORDER BY q.codigo
  `).bind(userId).all();
  return (result.results||[]).map(row=>row.codigo);
}
export async function getUser(db,userId){
  const row=await db.prepare(`
    SELECT u.id,u.login,u.ativo,p.codigo AS papel
    FROM usuarios u JOIN papeis p ON p.id=u.papel_id WHERE u.id=?1
  `).bind(userId).first();
  return row?shape(row,await permissionsFor(db,userId)):null;
}
export async function listUsers(db){
  const result=await db.prepare(`
    SELECT u.id,u.login,u.ativo,p.codigo AS papel
    FROM usuarios u JOIN papeis p ON p.id=u.papel_id ORDER BY u.id ASC
  `).all();
  const users=[];
  for(const row of result.results||[])users.push(shape(row,await permissionsFor(db,row.id)));
  return users;
}
export async function createUser(db,input){
  if(!input||typeof input!=="object"||Array.isArray(input)||
    Object.keys(input).some(k=>!["login","senha","papel"].includes(k))||
    typeof input.papel!=="string"||!["administrador","operador"].includes(input.papel))
    throw new UserError("invalid_body");
  const login=normalizeLogin(input.login);
  const password=validatePassword(input.senha);
  const hash=await hashPassword(password);
  const stamp=new Date().toISOString();
  try{
    const row=await db.prepare(`
      INSERT INTO usuarios(login,senha_hash,ativo,papel_id,criado_em,atualizado_em)
      SELECT ?1,?2,1,id,?3,?3 FROM papeis WHERE codigo=?4
      RETURNING id
    `).bind(login,hash,stamp,input.papel).first();
    if(!row)throw new UserError("invalid_role");
    return getUser(db,row.id);
  }catch(error){
    if(/UNIQUE constraint failed|unique constraint/i.test(String(error?.message||"")))throw new UserError("duplicate_login");
    throw error;
  }
}
export async function updateUser(db,userId,input,actorId){
  if(!input||typeof input!=="object"||Array.isArray(input)||
    Object.keys(input).some(k=>!["ativo","papel"].includes(k))||
    (!Object.hasOwn(input,"ativo")&&!Object.hasOwn(input,"papel"))||
    (Object.hasOwn(input,"ativo")&&typeof input.ativo!=="boolean")||
    (Object.hasOwn(input,"papel")&&!["administrador","operador"].includes(input.papel)))
    throw new UserError("invalid_update");
  const current=await getUser(db,userId);
  if(!current)return null;
  if(userId===actorId&&input.papel!==undefined&&input.papel!==current.papel)throw new UserError("self_role_change");
  const active=input.ativo??current.ativo;
  const role=input.papel??current.papel;
  const roleRow=await db.prepare("SELECT id FROM papeis WHERE codigo=?1").bind(role).first();
  if(!roleRow)throw new UserError("invalid_role");
  const stamp=new Date().toISOString();
  const losesAdmin=current.papel==="administrador"&&current.ativo&&(!active||role!=="administrador");
  const count=await db.prepare(`
    SELECT COUNT(*) AS total FROM usuarios u JOIN papeis p ON p.id=u.papel_id
    WHERE u.ativo=1 AND p.codigo='administrador'
  `).first();
  if(losesAdmin&&count.total<=1)throw new UserError("last_admin");
  const revoke=(!active||role!==current.papel);
  const result=await db.batch([
    db.prepare(`
      UPDATE usuarios SET ativo=?1,papel_id=?2,atualizado_em=?3
      WHERE id=?4 AND (
        NOT (ativo=1 AND (SELECT codigo FROM papeis WHERE id=papel_id)='administrador'
          AND (?1=0 OR ?2<>papel_id))
        OR (SELECT COUNT(*) FROM usuarios u JOIN papeis p ON p.id=u.papel_id
            WHERE u.ativo=1 AND p.codigo='administrador')>1
      )
    `).bind(active?1:0,roleRow.id,stamp,userId),
    db.prepare(`
      UPDATE sessoes SET revogada_em=?1
      WHERE usuario_id=?2 AND revogada_em IS NULL AND changes()=1
    `).bind(stamp,userId)
  ]);
  if(Number(result[0]?.meta?.changes||0)!==1){
    const still=await getUser(db,userId);
    if(!still)return null;
    const remaining=await db.prepare(`
      SELECT COUNT(*) AS total FROM usuarios u JOIN papeis p ON p.id=u.papel_id
      WHERE u.ativo=1 AND p.codigo='administrador'
    `).first();
    if(losesAdmin&&remaining.total<=1)throw new UserError("last_admin");
    throw new UserError("update_conflict");
  }
  return getUser(db,userId);
}
