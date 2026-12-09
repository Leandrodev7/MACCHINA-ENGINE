const WINDOW_SECONDS = 900;
const MAX_ATTEMPTS = 5;

export async function reserveLoginAttempt(db, keyHash, now = new Date()) {
  const nowIso = now.toISOString();
  const cutoff = new Date(now.getTime() - WINDOW_SECONDS * 1000).toISOString();

  await db.prepare("DELETE FROM tentativas_login WHERE instante <= ?1")
    .bind(cutoff).run();

  // A contagem e a inclusão ocorrem no mesmo statement SQLite. Isso evita
  // a corrida SELECT-then-INSERT entre requisições simultâneas.
  const inserted = await db.prepare(`
    INSERT INTO tentativas_login (chave_hash, instante)
    SELECT ?1, ?2
    WHERE (
      SELECT COUNT(*) FROM tentativas_login
      WHERE chave_hash = ?1 AND instante > ?3
    ) < ?4
    RETURNING id
  `).bind(keyHash, nowIso, cutoff, MAX_ATTEMPTS).first();

  return inserted !== null;
}

export async function clearLoginAttempts(db, keyHash) {
  await db.prepare("DELETE FROM tentativas_login WHERE chave_hash = ?1")
    .bind(keyHash).run();
}

export async function findUserForLogin(db, login) {
  const user = await db.prepare(`
    SELECT u.id, u.login, u.senha_hash, u.ativo, u.deve_trocar_senha, p.codigo AS papel
    FROM usuarios u
    JOIN papeis p ON p.id = u.papel_id
    WHERE u.login = ?1
    LIMIT 1
  `).bind(login).first();

  if (!user) return null;

  const result = await db.prepare(`
    SELECT q.codigo
    FROM papel_permissao pp
    JOIN permissoes q ON q.id = pp.permissao_id
    WHERE pp.papel_id = (
      SELECT papel_id FROM usuarios WHERE id = ?1
    )
    ORDER BY q.codigo
  `).bind(user.id).all();

  return {
    ...user,
    ativo: user.ativo === 1,
    deve_trocar_senha: user.deve_trocar_senha === 1,
    permissoes: new Set((result.results || []).map(row => row.codigo))
  };
}

export async function createSession(db, userId, tokenHash, expiresAt) {
  const row = await db.prepare(`
    INSERT INTO sessoes (usuario_id, token_hash, expira_em)
    SELECT id, ?2, ?3 FROM usuarios WHERE id = ?1 AND ativo = 1
    RETURNING id
  `).bind(userId, tokenHash, expiresAt).first();

  return row !== null;
}

export async function findSessionByTokenHash(db, tokenHash, now = new Date()) {
  const session = await db.prepare(`
    SELECT s.id AS sessao_id, s.token_hash, s.expira_em,
           u.id, u.login, u.ativo, u.deve_trocar_senha, p.codigo AS papel
    FROM sessoes s
    JOIN usuarios u ON u.id = s.usuario_id
    JOIN papeis p ON p.id = u.papel_id
    WHERE s.token_hash = ?1
      AND s.revogada_em IS NULL
      AND s.expira_em > ?2
      AND u.ativo = 1
    LIMIT 1
  `).bind(tokenHash, now.toISOString()).first();

  if (!session) return null;

  const result = await db.prepare(`
    SELECT q.codigo
    FROM papel_permissao pp
    JOIN permissoes q ON q.id = pp.permissao_id
    JOIN usuarios u ON u.papel_id = pp.papel_id
    WHERE u.id = ?1
    ORDER BY q.codigo
  `).bind(session.id).all();

  return {
    id: session.id,
    login: session.login,
    ativo: session.ativo === 1,
    deve_trocar_senha: session.deve_trocar_senha === 1,
    papel: session.papel,
    token_hash: session.token_hash,
    expira_em: session.expira_em,
    permissoes: new Set((result.results || []).map(row => row.codigo))
  };
}

export async function revokeSession(db, tokenHash, now = new Date()) {
  await db.prepare(`
    UPDATE sessoes SET revogada_em = ?2
    WHERE token_hash = ?1 AND revogada_em IS NULL
  `).bind(tokenHash, now.toISOString()).run();
}

export function parseBearerAuthorization(header) {
  if (typeof header !== "string" || header.length > 520) return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") return null;
  if (parts[1].length < 32 || parts[1].length > 128) return null;
  return parts[1];
}

export { MAX_ATTEMPTS, WINDOW_SECONDS };

export async function changePasswordAndRotateSession(db,userId,currentHash,newHash,tokenHash,expiresAt,now=new Date()){
 const stamp=now.toISOString();
 const result=await db.batch([
  db.prepare(`UPDATE usuarios SET senha_hash=?1,deve_trocar_senha=0,atualizado_em=?2
   WHERE id=?3 AND senha_hash=?4 AND deve_trocar_senha=1 AND ativo=1`)
   .bind(newHash,stamp,userId,currentHash),
  db.prepare(`UPDATE sessoes SET revogada_em=?1
   WHERE usuario_id=?2 AND revogada_em IS NULL AND changes()=1`)
   .bind(stamp,userId),
  db.prepare(`INSERT INTO sessoes(usuario_id,token_hash,expira_em)
   SELECT id,?1,?2 FROM usuarios
   WHERE id=?3 AND ativo=1 AND deve_trocar_senha=0 AND senha_hash=?4`)
   .bind(tokenHash,expiresAt,userId,newHash)
 ]);
 return Number(result[0]?.meta?.changes||0)===1 && Number(result[2]?.meta?.changes||0)===1;
}
