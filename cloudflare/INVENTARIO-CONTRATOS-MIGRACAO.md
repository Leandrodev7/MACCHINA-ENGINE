# Inventário de contratos para a migração Workers + D1

Data do levantamento: 2026-12-09
Fonte analisada: `main` em `da6489d058f5944ad2524a68fdfd082aa9ff8d64`.
Branch de trabalho: `migration/cloudflare-workers-d1`.

Este inventário é uma referência de implementação. Não representa uma API JavaScript pronta nem autoriza produção.

## Frontend que deve ser preservado

O frontend já é nativo, sem framework obrigatório:

- `frontend/index.html`
- `frontend/styles.css`
- `frontend/app.js` (87.802 bytes na fonte consultada)

A constante `API` em `frontend/app.js` usa `/api`. Portanto, a implantação Workers deve servir os arquivos estáticos e encaminhar `/api/*` para a API no mesmo domínio, mantendo os caminhos e formatos de resposta usados pelo navegador. Não é necessário reescrever a interface em React ou introduzir outra biblioteca.

## Mapa de rotas encontrado no FastAPI

| Área | Prefixo | Operações observadas |
|---|---|---|
| Autenticação | `/api/auth` | POST login, POST logout, GET me |
| Produtos | `/api/produtos` | POST criar, GET listar, GET por SKU, GET por código de barras, PUT atualizar, DELETE desativar, POST reativar, GET histórico, GET por ID |
| Referências | `/api/referencias` | GET listar por entidade, POST criar, GET por ID, PUT atualizar, DELETE desativar, POST reativar, GET histórico |
| Estoque | `/api/estoque` | GET saldo, POST movimentação, GET movimentações, GET resumo, GET conferência |
| Veículos | `/api/veiculos` | GET listar, POST criar, GET por ID, PUT atualizar, DELETE desativar, POST reativar, GET histórico |
| Compatibilidade | `/api/compatibilidade` | listar compatibilidades, confirmar, revogar/desativar e consultar histórico |
| Orçamentos | `/api/orcamentos` | GET listar, POST criar, GET por ID, PUT atualizar, PATCH status, DELETE cancelar, GET histórico, GET versões, GET versão |
| Usuários | `/api/usuarios` | POST criar, GET listar, GET por ID, PATCH atualizar |

Observação: a confirmação do caminho completo e dos parâmetros de cada rota deve ser feita lendo os decorators e os contratos Pydantic correspondentes durante a implementação. O inventário acima não substitui essa conferência.

## Módulos de negócio a portar

- Autorização: `backend/app/services/autorizacao.py` e dependências em `backend/app/api/deps.py`.
- Autenticação: `backend/app/api/auth.py`, `backend/app/services/seguranca.py`, repositório de identidade.
- Produtos: API, schemas, serviço, repositório e SQL em `backend/app/repositories/produto*`.
- Referências: API e repositórios de referência.
- Estoque: API, serviço e repositórios `estoque_repository.py` / `estoque_sql.py`.
- Veículos e compatibilidade: API e repositórios de veículo.
- Orçamentos: API e repositórios de orçamento.

A implementação JavaScript deve manter separação entre validação de entrada, autorização, regra de negócio e persistência. Não concentrar tudo em um único handler gigante.

## Esquema visível nas migrations remotas 0001 a 0005

Tabelas criadas explicitamente nas migrations remotas:

- Base de catálogo: `categorias`, `marcas`, `fabricantes`, `produtos`.
- Identidade: `papeis`, `permissoes`, `papel_permissao`, `usuarios`, `sessoes`.
- Referências e estoque: `fornecedores`, `estoques`, `movimentacoes_estoque`.
- Veículos: `veiculos`, `compatibilidades`.
- Orçamentos: `orcamentos`, `orcamento_itens`.
- Histórico append-only: `veiculo_historico`, `compatibilidade_historico`, `orcamento_historico`, `orcamento_versoes`, `produto_historico`, `referencia_historico`.
- Proteção de login: `tentativas_login`.

As migrations também acrescentam colunas, índices, chaves estrangeiras e checks a tabelas preexistentes. A lista não deve ser usada isoladamente como DDL final.

## Regras críticas já identificadas no código

### Estoque
O repositório SQL atual bloqueia produto e linha de estoque com `FOR UPDATE`, confere chave idempotente, valida hash dos dados, impede saldo negativo e atualiza saldo e histórico na mesma transação. No D1, substituir o bloqueio de linha por uma operação condicional atômica em `DB.batch()`, verificar os resultados de cada statement e provar concorrência com testes. Não usar leitura seguida de escrita desprotegida.

### Orçamentos
O repositório mantém histórico, versões e transições de status. A criação e atualização de orçamento não podem gerar movimentação nem alterar o saldo de estoque.

### Autenticação
Login usa limite persistente compartilhado por banco, resposta genérica para credenciais inválidas, hash falso para reduzir diferença temporal de usuário inexistente, token aleatório e persistência apenas do SHA-256 do token. Sessões expiram e podem ser revogadas.
O hash de senha atual é Argon2id com parâmetros definidos em `seguranca.py`. A migração não pode substituí-lo silenciosamente por PBKDF2. É obrigatório resolver a compatibilidade com Workers, validar vetores e medir custo no plano Free antes de habilitar autenticação.

### Histórico
As sete tabelas históricas identificadas são append-only. A versão D1 deve bloquear UPDATE e DELETE por triggers SQLite e também testar essas proibições diretamente. D1/SQLite não oferece TRUNCATE como PostgreSQL.

### Autorização
Todas as rotas operacionais devem validar sessão e permissão no servidor. O papel operador não pode receber permissões administrativas por conveniência de interface. A proteção não pode depender de esconder botões.

## Testes que devem ser portados ou recriados

A suíte remota possui testes para autenticação, estoque, identidade SQL, operações SQL, orçamentos, produtos, referências, veículos, configuração e frontend estático. O conjunto final local informado em 09/12 é maior que a suíte remota; não tratar a suíte remota como cobertura completa.

Obrigatórios no runtime Workers/D1:

1. Matriz administrador/operador por rota e método.
2. Login válido, inválido, usuário inativo, limite de tentativas, expiração e revogação de sessão.
3. Hash de senha e token, sem armazenamento de token puro.
4. Movimentações simultâneas no mesmo produto, saldo insuficiente, idempotência igual e colisão de chave com dados diferentes.
5. Falha intermediária em batch sem atualização parcial de saldo/histórico.
6. Imutabilidade de histórico.
7. Compatibilidade só após confirmação autorizada e revogação com histórico.
8. Último administrador ativo protegido sob concorrência.
9. Orçamento não altera estoque; transições, cancelamento e versões corretos.
10. Contratos HTTP consumidos pelo frontend, incluindo status codes e estrutura JSON.

## Bloqueio antes de fechar o DDL

O repositório remoto termina na migration `0005`. O fechamento local final informado inclui migration `0006`, 28 arquivos modificados e 9 arquivos não rastreados. Esses 37 itens ainda não estão na fonte remota consultável.

Não gerar DDL definitivo, não portar repositórios como se fossem atuais e não publicar até reconciliar a migration 0006 e os arquivos finais. Esse bloqueio evita reconstruir a versão anterior e perder as correções de concorrência e integridade feitas no fechamento local.
