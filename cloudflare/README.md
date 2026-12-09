# MACCHINA ENGINE no Cloudflare Workers

Esta pasta inicia a camada de hospedagem do frontend e o runtime HTTP da API. A migração funcional ainda não está concluída.

## Estado implementado

- Worker JavaScript sem dependência de framework.
- Frontend servido a partir de `../frontend`, preservando HTML, CSS e JavaScript existentes.
- `GET /api/health` para liveness.
- `GET /api/ready` para readiness real do D1. Sem binding ou sem banco acessível, responde 503.
- Cabeçalhos de segurança e respostas de API sem cache.
- Sem CORS aberto, sem credenciais, sem dados fictícios e sem fallback que declare o banco saudável indevidamente.

## Testes locais do Worker

Com Node.js instalado:

```sh
npm test
```

## Bloqueios explícitos antes de produção

1. Recuperar e reconciliar os arquivos finais locais e a migration 0006. A branch remota consultável ainda termina na migration 0005.
2. Converter o schema PostgreSQL completo para D1/SQLite, incluindo constraints, índices, FKs e sete tabelas históricas append-only. Não aplicar SQL PostgreSQL diretamente.
3. Resolver autenticação sem reduzir silenciosamente o Argon2id atual (Argon2id, time_cost=3, memory_cost=65536 KiB, parallelism=4). Workers não oferece suporte nativo a esse algoritmo. Qualquer alternativa exige análise de segurança, compatibilidade, benchmark e testes de migração de hashes.
4. Portar todas as rotas, permissões e regras de negócio. O papel operador não pode receber permissões administrativas.
5. Testar atomicidade e concorrência de movimentações de estoque usando operações D1 condicionais e batch transacional.
6. Portar a suíte e comprovar contratos HTTP do frontend.
7. Validar limites Free e deploy sem cartão/upgrade. Não configurar recurso pago nem anexar forma de pagamento.

## Importante

A API ainda não possui endpoints operacionais. Não implantar como sistema pronto para uso. O endpoint `/api/ready` deve ser usado como verificação de prontidão, não apenas `/api/health`.

## Identidade e catálogo: primeira migração D1

Arquivo: `migrations/0001_identity_catalog.sql`.

Inclui uma base SQLite/D1 para papéis, permissões, usuários, sessões, tentativas de login, categorias, marcas, fabricantes, produtos e histórico de produto. Inclui índice parcial de código de barras, FKs, checks e triggers que bloqueiam UPDATE/DELETE no histórico. O seed cria apenas papéis e permissões, nunca usuário ou senha padrão.

Essa migração é deliberadamente parcial. Ainda faltam fornecedores, estoque, movimentações, veículos, compatibilidades, orçamentos e os respectivos históricos. A migration local 0006 também precisa ser reconciliada antes de consolidar o schema.

## Hash de senha

`src/security/password.js` usa Argon2id via WebAssembly (`hash-wasm`) e preserva o perfil do backend Python: Argon2id v=19, m=65536 KiB, t=3, p=4, hash de 32 bytes e salt aleatório de 16 bytes. A representação PHC é mantida para permitir verificação de hashes existentes, sujeita à validação de compatibilidade cruzada com um hash real do banco local.

Os testes Node validam geração/verificação e rejeição de parâmetros diferentes. Isso ainda não comprova o limite de CPU de 10 ms do Workers Free. O benchmark no runtime Cloudflare é um bloqueio obrigatório antes de habilitar login em produção. Não reduzir parâmetros para contornar esse limite.

## Testes de schema

`test/schema.test.js` executa a migração em SQLite embutido do Node 22 e verifica tabelas, permissões do operador, índice parcial, FKs e imutabilidade do histórico de produtos.
