-- Requisito de troca de senha inicial, portado da migration PostgreSQL 0006.
ALTER TABLE usuarios
  ADD COLUMN deve_trocar_senha INTEGER NOT NULL DEFAULT 0
  CHECK (deve_trocar_senha IN (0, 1));
