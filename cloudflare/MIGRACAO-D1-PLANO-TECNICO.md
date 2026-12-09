# MACCHINA ENGINE: migração para Cloudflare Workers + D1

Status: branch de trabalho criada em 2026-12-09. Ainda não implantável.

## Proteção do projeto original

- Branch de origem: `main`.
- Branch isolada: `migration/cloudflare-workers-d1`.
- Nenhum commit foi feito em `main`.
- Nenhum recurso Cloudflare, banco ou serviço pago foi criado.
- Nenhum segredo foi copiado para este repositório.

## O que já pode ser reaproveitado

O frontend atual já está em HTML, CSS e JavaScript:

- `frontend/index.html`
- `frontend/styles.css`
- `frontend/app.js` (aproximadamente 88 KB)

O frontend usa o prefixo `/api` e já chama as rotas de autenticação, produtos, referências, estoque, veículos, compatibilidade, orçamentos e usuários. A migração deve manter os contratos HTTP consumidos por esse arquivo para evitar reconstruir a interface.

## Backend atual mapeado

O backend Python/FastAPI está dividido em:

- Autenticação e sessão: `backend/app/api/auth.py`, `backend/app/api/deps.py`, `backend/app/services/seguranca.py`.
- Produtos: `backend/app/api/produtos.py` e repositórios de produto.
- Referências: `backend/app/api/referencias.py`.
- Estoque e movimentações: `backend/app/api/estoque.py`.
- Veículos e compatibilidade: `backend/app/api/veiculos.py`.
- Orçamentos, histórico e versões: `backend/app/api/orcamentos.py`.
- Usuários e papéis: `backend/app/api/usuarios.py`.

Permissões são verificadas no servidor. Os papéis existentes são administrador e operador. A conversão deve manter a matriz de permissões do serviço `autorizacao.py`; não confiar em controles visuais do frontend.

## Regras que não podem regredir

1. Orçamentos não alteram saldo de estoque.
2. Toda movimentação de estoque exige tipo/operação, quantidade, motivo e usuário responsável.
3. Chave de operação e hash dos dados protegem idempotência e integridade.
4. Histórico operacional é append-only. UPDATE e DELETE precisam ser bloqueados também no D1.
5. Compatibilidade produto/veículo só pode existir quando confirmada por usuário autorizado. Nunca inferir compatibilidade.
6. Desativação e reativação precisam manter motivo, autor, data e histórico.
7. Impedir remoção/desativação do último administrador ativo.
8. Toda rota deve autenticar e validar a permissão correspondente no servidor.
9. Tokens de sessão devem ser aleatórios, armazenados apenas como hash, expirar e ser revogáveis.
10. Respostas de erro não podem revelar dados internos ou credenciais.

## Diferenças técnicas que exigem implementação, não substituição textual

- PostgreSQL usa tipos e recursos que não existem da mesma forma no SQLite/D1.
- A migration `0003_operacoes.py` cria tabelas operacionais, constraints, índices e triggers PostgreSQL em PL/pgSQL. Esses triggers precisam ser reescritos em SQL compatível com SQLite.
- A migration `0004` adiciona unicidade de código de barras; a regra deve ser mantida.
- A migration `0005` compartilha tentativas de login entre instâncias por meio do banco. Não substituir por contador em memória do Worker.
- O código Python usa bloqueios de linha (`FOR UPDATE`) em fluxos concorrentes. No D1, os fluxos críticos precisam ser redesenhados com statements condicionais e `DB.batch()` atômico, com verificação do resultado e testes de concorrência.
- A autenticação atual usa Argon2id com parâmetros explícitos (time_cost=3, memory_cost=65536, parallelism=4). Web Crypto não oferece Argon2id nativamente. Não trocar silenciosamente por PBKDF2 ou outro algoritmo. A solução de hash precisa ser compatível com Workers, medida no limite Free e validada contra vetores de teste antes de habilitar login.
- D1 tem limites diários no plano Free. Ao exceder limites, as operações podem falhar até a renovação da cota. Não configurar faturamento automático nem plano pago.

## Bloqueio de integridade da fonte

O repositório remoto `main` está atrás da cópia local final informada no relatório de 09/12/2026:

- Remoto: migrations até `0005`.
- Local final: migration `0006`, 28 arquivos modificados e 9 arquivos não rastreados, conforme o fechamento local.
- SHA do HEAD remoto/local: `da6489d058f5944ad2524a68fdfd082aa9ff8d64`, mas as alterações locais não commitadas não estão no remoto.

Portanto, a implementação não pode ser declarada equivalente ao fechamento local enquanto a migration `0006` e os 37 arquivos da árvore de trabalho final não forem recuperados por uma fonte acessível. Não inventar a migration nem assumir que `0005` é o esquema final.

## Sequência de implementação

1. Recuperar e conferir a fonte final local, incluindo migration `0006`, antes de fechar o esquema D1.
2. Criar migrations SQL D1 completas e versionadas, preservando FKs, CHECKs, índices, unicidade, históricos e append-only.
3. Implementar camada de acesso D1 e transações para estoque, desativação de produto, compatibilidade e último administrador.
4. Implementar autenticação, Argon2id compatível ou migração de hash formal e testada, sessões, revogação e rate limit persistente.
5. Implementar todas as rotas mantendo os contratos atuais do frontend.
6. Adicionar testes automatizados de regras, autorização, integridade, concorrência e regressão do frontend.
7. Rodar testes em ambiente Workers/D1 local e CI. Corrigir tudo antes de publicar.
8. Só então configurar produção Cloudflare no plano Free, sem cartão, sem upgrade e sem faturamento.

## Critério de liberação

Não publicar enquanto houver rota operacional faltando, migração incompleta, autenticação sem validação, teste crítico pendente ou incompatibilidade com o frontend. A branch é uma área isolada de migração, não uma versão de produção.
