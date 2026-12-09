const VEHICLE_FIELDS = "id, marca, modelo, versao, ano_inicio, ano_fim, ativo, desativado_por_usuario_id, desativado_em, motivo_desativacao, criado_em, atualizado_em";
const COMPAT_FIELDS = "id, produto_id, veiculo_id, fonte, confirmado_por_usuario_id, confirmado_em, observacao, ativo";
export class VehicleError extends Error {
  constructor(code) { super(code); this.name = "VehicleError"; this.code = code; }
}
function nowIso(){return new Date().toISOString();}
function shapeVehicle(row){return row?{...row,ativo:row.ativo===1}:null;}
function shapeCompatibility(row){return row?{...row,ativo:row.ativo===1}:null;}
function validateVehicle(input){
  if(!input||typeof input!=="object"||Array.isArray(input)) throw new VehicleError("invalid_body");
  const allowed=new Set(["marca","modelo","versao","ano_inicio","ano_fim"]);
  if(Object.keys(input).some(k=>!allowed.has(k))) throw new VehicleError("unknown_field");
  const marca=typeof input.marca==="string"?input.marca.trim():"";
  const modelo=typeof input.modelo==="string"?input.modelo.trim():"";
  let versao=input.versao==null||input.versao===""?null:(typeof input.versao==="string"?input.versao.trim():NaN);
  if(versao==="") versao=null;
  if(marca.length<2||marca.length>120) throw new VehicleError("invalid_marca");
  if(modelo.length<1||modelo.length>120) throw new VehicleError("invalid_modelo");
  if(typeof versao==="number"||(versao!==null&&versao.length>120)) throw new VehicleError("invalid_versao");
  const start=input.ano_inicio,end=input.ano_fim;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1900||end>2100||end<start||start>2100||end<1900) throw new VehicleError("invalid_years");
  return {marca,modelo,versao,ano_inicio:start,ano_fim:end};
}
function mapUnique(error){
  if(/UNIQUE constraint failed|unique constraint/i.test(String(error?.message||""))) throw new VehicleError("duplicate_vehicle");
  throw error;
}
async function history(db,table,idField,id,action,userId,observation=null,stamp=nowIso()){
  await db.prepare(`INSERT INTO ${table}(${idField},acao,usuario_id,criado_em,observacao) VALUES (?1,?2,?3,?4,?5)`)
    .bind(id,action,userId,stamp,observation).run();
}
export async function createVehicle(db,input,userId){
  const data=validateVehicle(input),stamp=nowIso();
  try{
    const result=await db.batch([
      db.prepare(`INSERT INTO veiculos(marca,modelo,versao,ano_inicio,ano_fim,criado_em,atualizado_em) VALUES (?1,?2,?3,?4,?5,?6,?6)`)
        .bind(data.marca,data.modelo,data.versao,data.ano_inicio,data.ano_fim,stamp),
      db.prepare(`INSERT INTO veiculo_historico(veiculo_id,acao,usuario_id,criado_em) SELECT last_insert_rowid(),'criado',?1,?2 WHERE changes()=1`)
        .bind(userId,stamp)
    ]);
    if(Number(result[0]?.meta?.changes||0)!==1) throw new VehicleError("create_failed");
  }catch(error){mapUnique(error);}
  const row=await db.prepare("SELECT id FROM veiculos WHERE lower(trim(marca))=lower(trim(?1)) AND lower(trim(modelo))=lower(trim(?2)) AND coalesce(lower(trim(versao)),'')=coalesce(lower(trim(?3)),'') AND ano_inicio=?4 AND ano_fim=?5")
    .bind(data.marca,data.modelo,data.versao,data.ano_inicio,data.ano_fim).first();
  return getVehicle(db,row.id);
}
export async function getVehicle(db,id){
  return shapeVehicle(await db.prepare(`SELECT ${VEHICLE_FIELDS} FROM veiculos WHERE id=?1`).bind(id).first());
}
export async function listVehicles(db,{marca=null,modelo=null,incluir_inativos=false,limit=20,offset=0}={}){
  const conditions=[],values=[];
  if(!incluir_inativos) conditions.push("ativo=1");
  if(typeof marca==="string"&&marca.trim()){
    const term=marca.trim();
    if(new TextEncoder().encode(term).length>50)throw new VehicleError("search_too_long");
    values.push(term);conditions.push(`instr(lower(marca),lower(?${values.length}))>0`);
  }
  if(typeof modelo==="string"&&modelo.trim()){
    const term=modelo.trim();
    if(new TextEncoder().encode(term).length>50)throw new VehicleError("search_too_long");
    values.push(term);conditions.push(`instr(lower(modelo),lower(?${values.length}))>0`);
  }
  const where=conditions.length?`WHERE ${conditions.join(" AND ")}`:"";
  const safeLimit=Number.isSafeInteger(limit)?Math.min(100,Math.max(1,limit)):20;
  const safeOffset=Number.isSafeInteger(offset)?Math.max(0,offset):0;
  const [items,total]=await Promise.all([
    db.prepare(`SELECT ${VEHICLE_FIELDS} FROM veiculos ${where} ORDER BY id ASC LIMIT ?${values.length+1} OFFSET ?${values.length+2}`).bind(...values,safeLimit,safeOffset).all(),
    db.prepare(`SELECT COUNT(*) AS total FROM veiculos ${where}`).bind(...values).first()
  ]);
  return {itens:(items.results||[]).map(shapeVehicle),total:total.total,limit:safeLimit,offset:safeOffset};
}
export async function updateVehicle(db,id,input,userId){
  const data=validateVehicle(input),stamp=nowIso();
  try{
    const result=await db.batch([
      db.prepare(`UPDATE veiculos SET marca=?1,modelo=?2,versao=?3,ano_inicio=?4,ano_fim=?5,atualizado_em=?6 WHERE id=?7`)
        .bind(data.marca,data.modelo,data.versao,data.ano_inicio,data.ano_fim,stamp,id),
      db.prepare(`INSERT INTO veiculo_historico(veiculo_id,acao,usuario_id,criado_em) SELECT ?1,'atualizado',?2,?3 WHERE changes()=1`)
        .bind(id,userId,stamp)
    ]);
    if(Number(result[0]?.meta?.changes||0)!==1) return null;
  }catch(error){mapUnique(error);}
  return getVehicle(db,id);
}
export async function deactivateVehicle(db,id,reason,userId){
  if(typeof reason!=="string"||reason.trim().length<3||reason.trim().length>500) throw new VehicleError("invalid_reason");
  const stamp=nowIso(),normalized=reason.trim();
  const result=await db.batch([
    db.prepare(`UPDATE veiculos SET ativo=0,desativado_por_usuario_id=?1,desativado_em=?2,motivo_desativacao=?3,atualizado_em=?2 WHERE id=?4 AND ativo=1`)
      .bind(userId,stamp,normalized,id),
    db.prepare(`INSERT INTO veiculo_historico(veiculo_id,acao,usuario_id,criado_em,observacao) SELECT ?1,'desativado',?2,?3,?4 WHERE changes()=1`)
      .bind(id,userId,stamp,normalized),
    db.prepare(`UPDATE compatibilidades SET ativo=0,desativado_por_usuario_id=?1,desativado_em=?2,motivo_desativacao='veículo desativado' WHERE veiculo_id=?3 AND ativo=1 AND changes()=1`)
      .bind(userId,stamp,id),
    db.prepare(`INSERT INTO compatibilidade_historico(compatibilidade_id,acao,usuario_id,criado_em,observacao)
      SELECT id,'desativada',?1,?2,'veículo desativado' FROM compatibilidades
      WHERE veiculo_id=?3 AND ativo=0 AND desativado_por_usuario_id=?1 AND desativado_em=?2
      AND motivo_desativacao='veículo desativado' AND changes()>0`)
      .bind(userId,stamp,id)
  ]);
  if(Number(result[0]?.meta?.changes||0)===1) return getVehicle(db,id);
  const current=await getVehicle(db,id);
  if(!current) return null;
  if(!current.ativo) throw new VehicleError("already_inactive");
  return null;
}
export async function reactivateVehicle(db,id,userId){
  const stamp=nowIso();
  const result=await db.batch([
    db.prepare(`UPDATE veiculos SET ativo=1,desativado_por_usuario_id=NULL,desativado_em=NULL,motivo_desativacao=NULL,atualizado_em=?1 WHERE id=?2 AND ativo=0`).bind(stamp,id),
    db.prepare(`INSERT INTO veiculo_historico(veiculo_id,acao,usuario_id,criado_em) SELECT ?1,'reativado',?2,?3 WHERE changes()=1`).bind(id,userId,stamp)
  ]);
  if(Number(result[0]?.meta?.changes||0)===1) return getVehicle(db,id);
  const current=await getVehicle(db,id);
  if(!current) return null;
  throw new VehicleError("already_active");
}
export async function vehicleHistory(db,id){
  const result=await db.prepare("SELECT id,veiculo_id,acao,usuario_id,criado_em,observacao FROM veiculo_historico WHERE veiculo_id=?1 ORDER BY id ASC").bind(id).all();
  return result.results||[];
}
export async function getCompatibility(db,id){
  return shapeCompatibility(await db.prepare(`SELECT ${COMPAT_FIELDS} FROM compatibilidades WHERE id=?1`).bind(id).first());
}
export async function listProductCompatibilities(db,productId){
  const product=await db.prepare("SELECT id,ativo FROM produtos WHERE id=?1").bind(productId).first();
  if(!product) return null;
  if(product.ativo!==1) return [];
  const result=await db.prepare(`SELECT c.${COMPAT_FIELDS.split(", ").join(", c.")} FROM compatibilidades c
    JOIN veiculos v ON v.id=c.veiculo_id
    WHERE c.produto_id=?1 AND c.ativo=1 AND v.ativo=1 ORDER BY c.id ASC`).bind(productId).all();
  return (result.results||[]).map(shapeCompatibility);
}
export async function confirmCompatibility(db,productId,vehicleId,input,userId){
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["confirmado","fonte","observacao"].includes(k))||input.confirmado!==true)
    throw new VehicleError("invalid_confirmation");
  if(typeof input.fonte!=="string"||input.fonte.trim().length<3||input.fonte.trim().length>500)
    throw new VehicleError("invalid_source");
  const observation=input.observacao==null?null:input.observacao;
  if(observation!==null&&(typeof observation!=="string"||observation.trim().length>2000))
    throw new VehicleError("invalid_observation");
  const product=await db.prepare("SELECT id,ativo FROM produtos WHERE id=?1").bind(productId).first();
  if(!product) throw new VehicleError("product_not_found");
  if(product.ativo!==1) throw new VehicleError("product_inactive");
  const vehicle=await getVehicle(db,vehicleId);
  if(!vehicle) throw new VehicleError("vehicle_not_found");
  if(!vehicle.ativo) throw new VehicleError("vehicle_inactive");
  const stamp=nowIso();
  try{
    const result=await db.batch([
      db.prepare(`INSERT INTO compatibilidades(produto_id,veiculo_id,fonte,confirmado_por_usuario_id,confirmado_em,observacao,criado_em)
        SELECT p.id,v.id,?1,?2,?3,?4,?3 FROM produtos p JOIN veiculos v ON v.id=?5
        WHERE p.id=?6 AND p.ativo=1 AND v.ativo=1`)
        .bind(input.fonte.trim(),userId,stamp,observation,vehicleId,productId),
      db.prepare(`INSERT INTO compatibilidade_historico(compatibilidade_id,acao,usuario_id,criado_em)
        SELECT last_insert_rowid(),'confirmada',?1,?2 WHERE changes()=1`).bind(userId,stamp)
    ]);
    if(Number(result[0]?.meta?.changes||0)!==1){
      const p=await db.prepare("SELECT ativo FROM produtos WHERE id=?1").bind(productId).first();
      if(!p) throw new VehicleError("product_not_found");
      if(p.ativo!==1) throw new VehicleError("product_inactive");
      const v=await getVehicle(db,vehicleId);
      if(!v) throw new VehicleError("vehicle_not_found");
      if(!v.ativo) throw new VehicleError("vehicle_inactive");
      throw new VehicleError("compatibility_conflict");
    }
  }catch(error){
    if(/UNIQUE constraint failed|unique constraint/i.test(String(error?.message||""))) throw new VehicleError("compatibility_duplicate");
    throw error;
  }
  const row=await db.prepare("SELECT id FROM compatibilidades WHERE produto_id=?1 AND veiculo_id=?2 AND ativo=1 ORDER BY id DESC LIMIT 1").bind(productId,vehicleId).first();
  return getCompatibility(db,row.id);
}
export async function deactivateCompatibility(db,id,reason,userId){
  if(typeof reason!=="string"||reason.trim().length<3||reason.trim().length>500) throw new VehicleError("invalid_reason");
  const stamp=nowIso(),normalized=reason.trim();
  const result=await db.batch([
    db.prepare(`UPDATE compatibilidades SET ativo=0,desativado_por_usuario_id=?1,desativado_em=?2,motivo_desativacao=?3 WHERE id=?4 AND ativo=1`).bind(userId,stamp,normalized,id),
    db.prepare(`INSERT INTO compatibilidade_historico(compatibilidade_id,acao,usuario_id,criado_em,observacao) SELECT ?1,'desativada',?2,?3,?4 WHERE changes()=1`).bind(id,userId,stamp,normalized)
  ]);
  if(Number(result[0]?.meta?.changes||0)===1) return getCompatibility(db,id);
  const current=await getCompatibility(db,id);
  if(!current) return null;
  if(!current.ativo) throw new VehicleError("compatibility_inactive");
  return null;
}
export async function compatibilityHistory(db,id){
  const result=await db.prepare("SELECT id,compatibilidade_id,acao,usuario_id,criado_em,observacao FROM compatibilidade_historico WHERE compatibilidade_id=?1 ORDER BY id ASC").bind(id).all();
  return result.results||[];
}
