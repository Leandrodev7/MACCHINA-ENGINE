# MACCHINA ENGINE | migração Cloudflare Workers + D1

Esta branch contém a implementação JavaScript em andamento. A aplicação original permanece preservada na `main`. O frontend HTML/CSS/JavaScript é servido como asset estático pelo Worker; a API e a persistência estão sendo portadas para JavaScript e SQLite/D1.

## O que já está implementado

- Worker sem framework, com health/readiness e cabeçalhos de segurança.
- Sessões Bearer com token aleatório de 256 bits, persistência somente do SHA-256, expiração e revogação.
- Autenticação Argon2id via WebAssembly, preservando o perfil de hash do backend Python.
- Autorização no servidor por permissão de papel.
- Produtos: criação, consulta, filtros, paginação, atualização, desativação, reativação e histórico.
- Referências: categorias, marcas, fabricantes e fornecedores, com CRUD, desativação, reativação e histórico.
- Estoque: ledger append-only, inventário inicial, entrada, saída, ajuste, idempotência por chave, saldo transacional, consulta, resumo e conferência.
- Veículos: CRUD, filtros, desativação, reativação e histórico.
- Compatibilidades: confirmação explícita, consulta, revogação e histórico. Desativar produto ou veículo encerra vínculos ativos e registra histórico na mesma transação.

## Migrations D1 presentes

| Arquivo | Conteúdo |
|---|---|
| `0001_identity_catalog.sql` | Identidade, papéis, permissões, sessões, categorias, marcas, fabricantes, produtos e histórico de produtos |
| `0002_vehicle_stock_compatibility.sql` | Veículos, saldos, compatibilidades e histórico de compatibilidades |
| `0003_reference_history.sql` | Fornecedores e histórico de referências |
| `0004_stock_movements.sql` | Movimentações imutáveis, constraints, índices e trigger de atualização do saldo |
| `0005_vehicle_history.sql` | Histórico append-only de veículos |

As migrations usam SQLite/D1, FKs, checks, índices e triggers. Os históricos de produto, referência, compatibilidade, veículo e movimentação bloqueiam UPDATE e DELETE.

## Testes

Execute com Node.js 22:

```sh
npm test
```

Os testes usam SQLite embutido para validar migrations e regras transacionais. O CI do GitHub Actions executa a mesma suíte. Isso não substitui o teste de integração no runtime Cloudflare e não comprova limites de CPU, binding D1 real ou concorrência sob carga.

## Bloqueios antes de produção

1. **Migration local 0006:** reconciliar o schema e as alterações finais locais antes de fechar o schema D1. A branch remota consultável não contém essa migration nem os 37 arquivos do fechamento local.
2. **Usuários e orçamentos:** ainda faltam os endpoints e regras completos dessas áreas, além da revisão final de todos os contratos HTTP consumidos pelo frontend.
3. **Argon2id no Workers Free:** o perfil mantido é Argon2id v=19, m=65536 KiB, t=3, p=4, digest de 32 bytes. A documentação do Cloudflare informa 10 ms de CPU por requisição no plano Free. O hash precisa ser medido no runtime real com esse perfil. Não reduzir parâmetros nem trocar o algoritmo para contornar a limitação.
4. **D1 real:** ainda não há binding, banco ou migration aplicada em conta Cloudflare. Validar importação, FKs, batches, triggers, backup e restauração.
5. **Integração e segurança:** testar login com hash real já existente, revogação de sessão, troca obrigatória de senha, permissões de cada papel, concorrência, contratos de todas as telas e os limites Free.
6. **Publicação:** só depois de resolver os bloqueios acima e comprovar que a hospedagem permanece em R$ 0,00, sem cartão, upgrade ou cobrança.

## Estado operacional

- Não há deploy de produção.
- Não há banco D1 de produção configurado.
- A `main` não foi alterada.
- Nenhum dado real foi migrado.
- O endpoint `/api/ready` responde 503 enquanto D1 não estiver configurado.
- Não usar esta branch como sistema pronto para operação.

Documentação oficial do limite de CPU: https://developers.cloudflare.com/workers/platform/limits/
