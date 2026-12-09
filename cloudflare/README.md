# MACCHINA ENGINE | Cloudflare Workers + D1

Branch isolada para portar a aplicação para JavaScript e D1. O frontend HTML/CSS/JavaScript original é preservado como asset do Worker. A `main` continua intacta.

## Funcionalidades já portadas

- Worker HTTP sem framework, health/readiness e cabeçalhos de segurança.
- Login Bearer, sessão aleatória de 256 bits, persistência apenas do SHA-256, expiração, logout e verificação de sessão.
- Hash Argon2id via WebAssembly com os parâmetros do backend Python.
- Autorização por permissão no servidor.
- Produtos: criar, consultar, listar, filtrar, atualizar, desativar, reativar e histórico.
- Referências: categorias, marcas, fabricantes e fornecedores, com CRUD, desativação, reativação e histórico. Os caminhos públicos preservam o contrato do frontend: `/api/categorias`, `/api/marcas`, `/api/fabricantes` e `/api/fornecedores`.
- Estoque: inventário inicial, entrada, saída, ajuste, chave idempotente, ledger append-only, saldo transacional, consulta, resumo e conferência.
- Veículos: CRUD, filtros, desativação, reativação e histórico.
- Compatibilidades: confirmação explícita, consulta, revogação e histórico. Desativar produto ou veículo encerra os vínculos ativos e grava o histórico na mesma transação.
- Usuários: criação com senha forte, listagem, consulta, ativação/desativação, alteração de papel, revogação de sessões e proteção transacional do último administrador.
- Orçamentos: criação, listagem, edição, transições de status, cancelamento, histórico e snapshots de versões. Valores são armazenados em centavos inteiros. Orçamento não movimenta estoque.

## Migrations do schema Cloudflare D1

| Arquivo | Conteúdo |
|---|---|
| `0001_identity_catalog.sql` | Identidade, papéis, permissões, sessões, tentativas, referências, produtos e histórico de produtos |
| `0002_vehicle_stock_compatibility.sql` | Veículos, saldo e compatibilidades |
| `0003_reference_history.sql` | Fornecedores e histórico de referências |
| `0004_stock_movements.sql` | Ledger imutável de estoque e trigger de saldo |
| `0005_vehicle_history.sql` | Histórico imutável de veículos |
| `0006_quote_workflow.sql` | Orçamentos, itens, histórico e versões imutáveis |

A migration D1 `0006_quote_workflow.sql` é específica desta branch. Ela **não substitui** a migration PostgreSQL local 0006, cujo conteúdo ainda precisa ser reconciliado.

Históricos de produtos, referências, veículos, compatibilidades, movimentações e orçamentos bloqueiam UPDATE e DELETE por trigger.

## Validação automatizada

- Node.js 22, SQLite embutido e adaptadores de teste para D1.
- Última suíte confirmada: **88 testes aprovados, 0 falhas, 0 ignorados** no CI, execução `48349370327`.
- O workflow agora também executa `wrangler deploy --dry-run` para validar o bundle sem publicar. Essa nova etapa está em validação.
- Testes Node/SQLite não substituem a integração com D1 real, o runtime Cloudflare ou teste de carga.

Para executar a suíte:

```sh
npm test
```

## Bloqueios para uso real

1. **Reconciliação local:** importar a migration PostgreSQL local 0006 e as 37 alterações/arquivos do fechamento final. O GitHub remoto ainda não contém esse conjunto local.
2. **Troca obrigatória de senha:** conferir e portar o campo/regra `deve_trocar_senha` do fechamento local. O fluxo JavaScript ainda não aplica essa exigência.
3. **Primeiro administrador:** D1 ainda não tem usuário inicial. Não existe usuário/senha padrão nem bootstrap público; precisamos definir um provisionamento administrativo seguro antes do primeiro login.
4. **Argon2id no Workers Free:** perfil preservado: v=19, m=65536 KiB, t=3, p=4, hash 32 bytes. O limite documentado do Workers Free é 10 ms de CPU por requisição. O hash precisa ser medido no runtime Cloudflare real. Não reduzir parâmetros nem trocar o algoritmo para contornar a limitação.
5. **D1 real:** ainda não há binding, banco ou migration aplicada em conta Cloudflare. Validar batches, FKs, triggers, concorrência, backup e restauração.
6. **Integração final:** testar todas as telas com o Worker/D1 real, revisar os 11 grupos de AppSec, LGPD, cabeçalhos, limites e comportamento do plano Free.
7. **Custo:** só publicar depois de comprovar custo absoluto de R$ 0,00, sem cartão, upgrade, cobrança ou recurso que possa escalar para plano pago.

## Estado operacional

- Nenhum deploy de produção foi feito.
- Nenhum D1 de produção foi criado ou alterado.
- Nenhum dado real foi migrado.
- Nenhuma configuração Supabase foi tocada.
- `main` permanece preservada.
- `/api/ready` continua respondendo 503 sem binding D1.
- Esta branch ainda não é uma versão pronta para operação.

Limites oficiais: https://developers.cloudflare.com/workers/platform/limits/
