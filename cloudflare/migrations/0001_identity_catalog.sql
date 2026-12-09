-- MACCHINA ENGINE / D1
-- Base portável para identidade e catálogo. Ainda não é o schema completo.
-- Não aplicar em produção antes da reconciliação da migration PostgreSQL 0006.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS papeis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE CHECK (length(trim(codigo)) BETWEEN 1 AND 40)
);

CREATE TABLE IF NOT EXISTS permissoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE CHECK (length(trim(codigo)) BETWEEN 1 AND 80)
);

CREATE TABLE IF NOT EXISTS papel_permissao (
  papel_id INTEGER NOT NULL REFERENCES papeis(id) ON DELETE RESTRICT,
  permissao_id INTEGER NOT NULL REFERENCES permissoes(id) ON DELETE RESTRICT,
  PRIMARY KEY (papel_id, permissao_id)
);

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL UNIQUE CHECK (length(login) BETWEEN 3 AND 80),
  senha_hash TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  papel_id INTEGER NOT NULL REFERENCES papeis(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expira_em TEXT NOT NULL,
  revogada_em TEXT
);
CREATE INDEX IF NOT EXISTS ix_sessoes_usuario_id ON sessoes(usuario_id);

CREATE TABLE IF NOT EXISTS tentativas_login (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chave_hash TEXT NOT NULL CHECK (length(chave_hash) = 64),
  instante TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_tentativas_login_chave_instante
  ON tentativas_login(chave_hash, instante);
CREATE INDEX IF NOT EXISTS ix_tentativas_login_instante
  ON tentativas_login(instante);

CREATE TABLE IF NOT EXISTS categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);

CREATE TABLE IF NOT EXISTS marcas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);

CREATE TABLE IF NOT EXISTS fabricantes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);

CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 150),
  sku TEXT NOT NULL UNIQUE CHECK (length(trim(sku)) BETWEEN 3 AND 40),
  codigo_barras TEXT,
  descricao TEXT CHECK (descricao IS NULL OR length(descricao) <= 1000),
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE RESTRICT,
  marca_id INTEGER REFERENCES marcas(id) ON DELETE RESTRICT,
  fabricante_id INTEGER REFERENCES fabricantes(id) ON DELETE RESTRICT,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
  desativado_por_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  desativado_em TEXT,
  motivo_desativacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (categoria_id IS NULL OR categoria_id > 0),
  CHECK (marca_id IS NULL OR marca_id > 0),
  CHECK (fabricante_id IS NULL OR fabricante_id > 0),
  CHECK (
    (ativo = 1 AND desativado_por_usuario_id IS NULL AND desativado_em IS NULL AND motivo_desativacao IS NULL)
    OR
    (ativo = 0 AND desativado_por_usuario_id IS NOT NULL AND desativado_em IS NOT NULL
      AND motivo_desativacao IS NOT NULL AND length(trim(motivo_desativacao)) BETWEEN 3 AND 500)
  )
);
CREATE INDEX IF NOT EXISTS ix_produtos_codigo_barras ON produtos(codigo_barras);
CREATE UNIQUE INDEX IF NOT EXISTS uq_produtos_codigo_barras
  ON produtos(codigo_barras)
  WHERE codigo_barras IS NOT NULL AND trim(codigo_barras) <> '';
CREATE INDEX IF NOT EXISTS ix_produtos_categoria_id ON produtos(categoria_id);
CREATE INDEX IF NOT EXISTS ix_produtos_marca_id ON produtos(marca_id);
CREATE INDEX IF NOT EXISTS ix_produtos_fabricante_id ON produtos(fabricante_id);
CREATE INDEX IF NOT EXISTS ix_produtos_ativo ON produtos(ativo);

CREATE TABLE IF NOT EXISTS produto_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE RESTRICT,
  acao TEXT NOT NULL CHECK (acao IN ('criado','atualizado','desativado','reativado')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  observacao TEXT CHECK (observacao IS NULL OR length(trim(observacao)) <= 2000),
  CHECK (acao <> 'desativado' OR (observacao IS NOT NULL AND length(trim(observacao)) BETWEEN 3 AND 500))
);
CREATE INDEX IF NOT EXISTS ix_produto_historico_produto_id ON produto_historico(produto_id);

CREATE TRIGGER IF NOT EXISTS tg_produto_historico_no_update
BEFORE UPDATE ON produto_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: UPDATE proibido');
END;

CREATE TRIGGER IF NOT EXISTS tg_produto_historico_no_delete
BEFORE DELETE ON produto_historico
BEGIN
  SELECT RAISE(ABORT, 'append-only: DELETE proibido');
END;

-- Seed idempotente de papéis e permissões. Não cria usuário nem senha padrão.
INSERT OR IGNORE INTO papeis(codigo) VALUES ('administrador'), ('operador');

INSERT OR IGNORE INTO permissoes(codigo) VALUES
 ('produto:ler'), ('produto:criar'), ('produto:atualizar'), ('produto:excluir'),
 ('referencia:ler'), ('referencia:gerenciar'),
 ('estoque:ler'), ('estoque:movimentar'), ('estoque:conferir'),
 ('veiculo:ler'), ('veiculo:gerenciar'),
 ('compatibilidade:ler'), ('compatibilidade:confirmar'), ('compatibilidade:revogar'),
 ('orcamento:ler'), ('orcamento:gerenciar'), ('usuario:gerenciar');

INSERT OR IGNORE INTO papel_permissao(papel_id, permissao_id)
SELECT p.id, q.id FROM papeis p CROSS JOIN permissoes q
WHERE p.codigo = 'administrador';

INSERT OR IGNORE INTO papel_permissao(papel_id, permissao_id)
SELECT p.id, q.id FROM papeis p JOIN permissoes q
WHERE p.codigo = 'operador'
  AND q.codigo IN (
    'produto:ler','produto:criar','produto:atualizar',
    'referencia:ler','estoque:ler','estoque:movimentar',
    'veiculo:ler','compatibilidade:ler','compatibilidade:confirmar',
    'orcamento:ler','orcamento:gerenciar'
  );
