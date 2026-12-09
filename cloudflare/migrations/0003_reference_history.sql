-- MACCHINA ENGINE / D1
-- Migration 0003: fornecedores e histórico append-only de referências.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS fornecedores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE CHECK (length(trim(nome)) BETWEEN 2 AND 120),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);

CREATE TABLE IF NOT EXISTS referencia_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entidade TEXT NOT NULL CHECK (entidade IN ('categorias','marcas','fabricantes','fornecedores')),
  registro_id INTEGER NOT NULL CHECK (registro_id > 0),
  acao TEXT NOT NULL CHECK (acao IN ('criado','atualizado','desativado','reativado')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  CHECK (acao <> 'desativado' OR (observacao IS NOT NULL AND length(trim(observacao)) BETWEEN 3 AND 500))
);
CREATE INDEX IF NOT EXISTS ix_referencia_historico_registro
  ON referencia_historico(entidade, registro_id);

CREATE TRIGGER IF NOT EXISTS tg_referencia_historico_no_update
BEFORE UPDATE ON referencia_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: UPDATE proibido');
END;

CREATE TRIGGER IF NOT EXISTS tg_referencia_historico_no_delete
BEFORE DELETE ON referencia_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: DELETE proibido');
END;
