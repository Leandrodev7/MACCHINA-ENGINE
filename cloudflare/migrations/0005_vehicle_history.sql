-- MACCHINA ENGINE / D1
-- Migration 0005: histórico imutável de veículos.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS veiculo_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  veiculo_id INTEGER NOT NULL REFERENCES veiculos(id) ON DELETE RESTRICT,
  acao TEXT NOT NULL CHECK (acao IN ('criado','atualizado','desativado','reativado')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  CHECK (acao <> 'desativado' OR (observacao IS NOT NULL AND length(trim(observacao)) BETWEEN 3 AND 500))
);
CREATE INDEX IF NOT EXISTS ix_veiculo_historico_veiculo_id ON veiculo_historico(veiculo_id);

CREATE TRIGGER IF NOT EXISTS tg_veiculo_historico_no_update
BEFORE UPDATE ON veiculo_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: UPDATE proibido');
END;
CREATE TRIGGER IF NOT EXISTS tg_veiculo_historico_no_delete
BEFORE DELETE ON veiculo_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: DELETE proibido');
END;
