-- MACCHINA ENGINE / D1
-- Migration 0006 do schema Cloudflare. Não é a migration 0006 PostgreSQL local.
-- Orçamentos mantêm snapshots monetários em centavos inteiros para evitar float.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS orcamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chave_criacao TEXT NOT NULL UNIQUE CHECK (length(chave_criacao) = 36),
  cliente_nome TEXT NOT NULL CHECK (length(trim(cliente_nome)) BETWEEN 2 AND 150),
  observacoes TEXT CHECK (observacoes IS NULL OR length(trim(observacoes)) <= 2000),
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','enviado','aprovado','cancelado')),
  versao INTEGER NOT NULL DEFAULT 1 CHECK (versao >= 1),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_orcamentos_status ON orcamentos(status);
CREATE INDEX IF NOT EXISTS ix_orcamentos_criado_em ON orcamentos(criado_em);
CREATE INDEX IF NOT EXISTS ix_orcamentos_usuario_id ON orcamentos(usuario_id);

CREATE TABLE IF NOT EXISTS orcamento_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  orcamento_id INTEGER NOT NULL REFERENCES orcamentos(id) ON DELETE RESTRICT,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE RESTRICT,
  produto_nome TEXT NOT NULL CHECK (length(trim(produto_nome)) BETWEEN 1 AND 150),
  produto_sku TEXT NOT NULL CHECK (length(trim(produto_sku)) BETWEEN 1 AND 40),
  descricao TEXT CHECK (descricao IS NULL OR length(trim(descricao)) <= 2000),
  quantidade INTEGER NOT NULL CHECK (quantidade BETWEEN 1 AND 1000000),
  preco_unitario_centavos INTEGER NOT NULL CHECK (preco_unitario_centavos BETWEEN 0 AND 999999999),
  subtotal_centavos INTEGER NOT NULL CHECK (
    subtotal_centavos >= 0 AND subtotal_centavos = quantidade * preco_unitario_centavos
  )
);
CREATE INDEX IF NOT EXISTS ix_orcamento_itens_orcamento_id ON orcamento_itens(orcamento_id);

-- Um produto precisa estar ativo para entrar em um orçamento novo.
-- Em revisão, o snapshot anterior permite manter item de produto desativado.
CREATE TRIGGER IF NOT EXISTS tg_orcamento_item_produto_ativo
BEFORE INSERT ON orcamento_itens
WHEN NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND ativo = 1)
 AND NOT EXISTS (
   SELECT 1 FROM orcamento_itens
   WHERE orcamento_id = NEW.orcamento_id AND produto_id = NEW.produto_id
 )
BEGIN
  SELECT RAISE(ABORT, 'produto_inexistente_ou_inativo');
END;

CREATE TABLE IF NOT EXISTS orcamento_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  orcamento_id INTEGER NOT NULL REFERENCES orcamentos(id) ON DELETE RESTRICT,
  acao TEXT NOT NULL CHECK (acao IN ('criado','atualizado','status_alterado','versao_gerada','cancelado')),
  versao INTEGER NOT NULL CHECK (versao >= 1),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  CHECK (acao <> 'cancelado' OR (observacao IS NOT NULL AND length(trim(observacao)) BETWEEN 3 AND 500))
);
CREATE INDEX IF NOT EXISTS ix_orcamento_historico_orcamento_id ON orcamento_historico(orcamento_id);

CREATE TABLE IF NOT EXISTS orcamento_versoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  orcamento_id INTEGER NOT NULL REFERENCES orcamentos(id) ON DELETE RESTRICT,
  versao INTEGER NOT NULL CHECK (versao >= 1),
  status TEXT NOT NULL CHECK (status IN ('rascunho','enviado','aprovado','cancelado')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  motivo TEXT NOT NULL CHECK (length(trim(motivo)) BETWEEN 3 AND 500),
  conteudo TEXT NOT NULL CHECK (json_valid(conteudo)),
  UNIQUE (orcamento_id, versao)
);
CREATE INDEX IF NOT EXISTS ix_orcamento_versoes_orcamento_id ON orcamento_versoes(orcamento_id);

CREATE TRIGGER IF NOT EXISTS tg_orcamento_historico_no_update
BEFORE UPDATE ON orcamento_historico
BEGIN SELECT RAISE(ABORT, 'append-only: UPDATE proibido'); END;
CREATE TRIGGER IF NOT EXISTS tg_orcamento_historico_no_delete
BEFORE DELETE ON orcamento_historico
BEGIN SELECT RAISE(ABORT, 'append-only: DELETE proibido'); END;
CREATE TRIGGER IF NOT EXISTS tg_orcamento_versoes_no_update
BEFORE UPDATE ON orcamento_versoes
BEGIN SELECT RAISE(ABORT, 'append-only: UPDATE proibido'); END;
CREATE TRIGGER IF NOT EXISTS tg_orcamento_versoes_no_delete
BEFORE DELETE ON orcamento_versoes
BEGIN SELECT RAISE(ABORT, 'append-only: DELETE proibido'); END;
