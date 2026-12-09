-- MACCHINA ENGINE / D1
-- Migration 0004: movimentações de estoque imutáveis e idempotentes.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS movimentacoes_estoque (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE RESTRICT,
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada','saida','ajuste','inventario')),
  quantidade INTEGER NOT NULL CHECK (
    (tipo IN ('entrada','saida') AND quantidade > 0)
    OR (tipo IN ('ajuste','inventario') AND quantidade >= 0)
  ),
  saldo_anterior INTEGER NOT NULL CHECK (saldo_anterior >= 0),
  saldo_posterior INTEGER NOT NULL CHECK (saldo_posterior >= 0 AND saldo_posterior <= 2147483647),
  motivo TEXT NOT NULL CHECK (length(trim(motivo)) BETWEEN 3 AND 500),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  chave_operacao TEXT NOT NULL UNIQUE CHECK (length(trim(chave_operacao)) BETWEEN 8 AND 80),
  dados_hash TEXT NOT NULL CHECK (length(dados_hash) = 64 AND dados_hash NOT GLOB '*[^0-9a-f]*'),
  movimentacao_origem_id INTEGER,
  UNIQUE (id, produto_id),
  FOREIGN KEY (movimentacao_origem_id, produto_id)
    REFERENCES movimentacoes_estoque(id, produto_id) ON DELETE RESTRICT,
  CHECK (movimentacao_origem_id IS NULL OR movimentacao_origem_id <> id),
  CHECK (
    (tipo = 'entrada' AND saldo_posterior = saldo_anterior + quantidade)
    OR (tipo = 'saida' AND saldo_posterior = saldo_anterior - quantidade)
    OR (tipo IN ('ajuste','inventario') AND saldo_posterior = quantidade)
  )
);
CREATE INDEX IF NOT EXISTS ix_movimentacoes_produto_id ON movimentacoes_estoque(produto_id);
CREATE INDEX IF NOT EXISTS ix_movimentacoes_tipo ON movimentacoes_estoque(tipo);
CREATE INDEX IF NOT EXISTS ix_movimentacoes_criado_em ON movimentacoes_estoque(criado_em);
CREATE INDEX IF NOT EXISTS ix_movimentacoes_usuario_id ON movimentacoes_estoque(usuario_id);

CREATE TRIGGER IF NOT EXISTS tg_movimentacoes_no_update
BEFORE UPDATE ON movimentacoes_estoque
BEGIN
  SELECT RAISE(ABORT, 'append-only: UPDATE proibido');
END;
CREATE TRIGGER IF NOT EXISTS tg_movimentacoes_no_delete
BEFORE DELETE ON movimentacoes_estoque
BEGIN
  SELECT RAISE(ABORT, 'append-only: DELETE proibido');
END;

-- O saldo é uma projeção atualizável do ledger. O trigger mantém ambos
-- sincronizados na mesma transação que insere a movimentação.
CREATE TRIGGER IF NOT EXISTS tg_movimentacoes_atualiza_saldo
AFTER INSERT ON movimentacoes_estoque
BEGIN
  UPDATE estoques
  SET saldo = NEW.saldo_posterior,
      atualizado_em = NEW.criado_em
  WHERE produto_id = NEW.produto_id;
END;
