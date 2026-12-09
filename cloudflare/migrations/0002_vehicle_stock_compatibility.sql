-- MACCHINA ENGINE / D1
-- Migration 0002: estruturas necessárias para saldo e compatibilidade.
-- Movimentações e regras completas de estoque serão adicionadas em migration própria.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS veiculos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  marca TEXT NOT NULL CHECK (length(trim(marca)) BETWEEN 2 AND 120),
  modelo TEXT NOT NULL CHECK (length(trim(modelo)) BETWEEN 1 AND 120),
  versao TEXT CHECK (versao IS NULL OR length(trim(versao)) BETWEEN 1 AND 120),
  ano_inicio INTEGER NOT NULL CHECK (ano_inicio BETWEEN 1900 AND 2100),
  ano_fim INTEGER NOT NULL CHECK (ano_fim BETWEEN 1900 AND 2100 AND ano_fim >= ano_inicio),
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_veiculos_chave
  ON veiculos(lower(trim(marca)), lower(trim(modelo)), coalesce(lower(trim(versao)), ''), ano_inicio, ano_fim);
CREATE INDEX IF NOT EXISTS ix_veiculos_modelo ON veiculos(lower(trim(modelo)));

CREATE TABLE IF NOT EXISTS estoques (
  produto_id INTEGER PRIMARY KEY REFERENCES produtos(id) ON DELETE RESTRICT,
  saldo INTEGER NOT NULL CHECK (saldo >= 0),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS compatibilidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE RESTRICT,
  veiculo_id INTEGER NOT NULL REFERENCES veiculos(id) ON DELETE RESTRICT,
  fonte TEXT NOT NULL CHECK (length(trim(fonte)) BETWEEN 3 AND 500),
  confirmado_por_usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  confirmado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);
CREATE INDEX IF NOT EXISTS ix_compatibilidades_produto_id ON compatibilidades(produto_id);
CREATE INDEX IF NOT EXISTS ix_compatibilidades_veiculo_id ON compatibilidades(veiculo_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_compatibilidades_ativas
  ON compatibilidades(produto_id, veiculo_id) WHERE ativo = 1;

CREATE TABLE IF NOT EXISTS compatibilidade_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  compatibilidade_id INTEGER NOT NULL REFERENCES compatibilidades(id) ON DELETE RESTRICT,
  acao TEXT NOT NULL CHECK (acao IN ('confirmada','desativada')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  CHECK (acao <> 'desativada' OR (observacao IS NOT NULL AND length(trim(observacao)) BETWEEN 3 AND 500))
);
CREATE INDEX IF NOT EXISTS ix_compatibilidade_historico_id
  ON compatibilidade_historico(compatibilidade_id);

CREATE TRIGGER IF NOT EXISTS tg_compatibilidade_historico_no_update
BEFORE UPDATE ON compatibilidade_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: UPDATE proibido');
END;

CREATE TRIGGER IF NOT EXISTS tg_compatibilidade_historico_no_delete
BEFORE DELETE ON compatibilidade_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: DELETE proibido');
END;
