# MACCHINA ENGINE | Workers, D1 e Neon Functions

Branch isolada para a migração do MACCHINA ENGINE para JavaScript. O frontend HTML/CSS/JavaScript original é servido pelo Worker. A API e o banco estão sendo portados para Worker + D1; o cálculo Argon2id foi isolado em uma Neon Function para não exceder o limite de CPU do Workers Free. A `main` continua intacta.

## Funcionalidades portadas para JavaScript

- Worker HTTP sem framework, health/readiness e cabeçalhos de segurança.
- Login Bearer, token aleatório de 256 bits, armazenamento somente do SHA-256, expiração, logout e rate limit persistente por IP e por combinação de conta/IP.
- Argon2id remoto, com os parâmetros do backend Python preservados.
- Autorização por permissão no servidor.
- Produtos: criação, consulta, filtros, paginação, atualização, desativação, reativação e histórico.
- Referências: categorias, marcas, fabricantes e fornecedores, com CRUD, desativação, reativação e histórico. Os caminhos públicos mantêm o contrato do frontend: `/api/categorias`, `/api/marcas`, `/api/fabricantes` e `/api/fornecedores`.
- Estoque: inventário inicial, entrada, saída, ajuste, idempotência, ledger append-only, saldo transacional, consulta, resumo e conferência.
- Veículos: CRUD, filtros, desativação, reativação e histórico.
- Compatibilidades: confirmação explícita, consulta, revogação e histórico. Desativar produto ou veículo encerra vínculos ativos e registra histórico.
- Usuários: criação com senha forte, listagem, consulta, ativação/desativação, alteração de papel, revogação de sessões e proteção do último administrador.
- Primeiro acesso: usuários criados pela API recebem `deve_trocar_senha=1`; o servidor bloqueia as demais rotas até a troca, valida a senha atual e a nova senha, revoga sessões antigas e emite um token novo. A interface apresenta a tela obrigatória de nova senha. A migration D1 é `0007_password_change_required.sql`, correspondente à regra da migration PostgreSQL local 0006.
- Orçamentos: criação, listagem, edição, transições, cancelamento, histórico e snapshots de versões. Valores monetários usam centavos inteiros. Orçamento não movimenta estoque.

## Argon2id fora do Worker

Workers Free têm limite de 10 ms de CPU por requisição. O perfil Argon2id usado pelo sistema consome muito mais processamento e memória. O Worker agora faz uma chamada HTTPS autenticada à Neon Function `argonhash`, que executa Argon2id em Node.js 24 e retorna somente o hash ou o resultado booleano da verificação.

O serviço não acessa nem armazena dados de usuários. A chave compartilhada fica em secrets nos dois provedores; o navegador nunca recebe essa chave. A função rejeita chamadas sem autenticação, valida o corpo e não registra senhas.

Neon Free inclui 1 milhão de invocações, 10 active Capacity-Hours e 400 waiting Capacity-Hours por projeto. O plano é permanente e não exige cartão. O limite do plano Free suspende o recurso excedido até a renovação, em vez de cobrar excedente. O serviço ainda não foi provisionado.

## Migrations do schema Cloudflare D1

| Arquivo | Conteúdo |
|---|---|
| `0001_identity_catalog.sql` | Identidade, papéis, permissões, sessões, referências, produtos e histórico de produtos |
| `0002_vehicle_stock_compatibility.sql` | Veículos, saldo e compatibilidades |
| `0003_reference_history.sql` | Fornecedores e histórico de referências |
| `0004_stock_movements.sql` | Ledger imutável de estoque e trigger de saldo |
| `0005_vehicle_history.sql` | Histórico imutável de veículos |
| `0006_quote_workflow.sql` | Orçamentos, itens, histórico e versões imutáveis |
| `0007_password_change_required.sql` | Exigência de troca de senha no primeiro acesso |

As migrations D1 `0006_quote_workflow.sql` e `0007_password_change_required.sql` são específicas desta branch e não substituem a migration PostgreSQL local 0006. Históricos de produtos, referências, veículos, compatibilidades, movimentações e orçamentos bloqueiam UPDATE e DELETE por trigger.

## Validação automatizada

Último CI confirmado no commit `a22f95c71a416fe6bc1afcb7f037b93028af51bc`:

- 101 testes Worker/D1 aprovados.
- 3 testes Neon Argon2id aprovados.
- Sintaxe do frontend JavaScript validada no CI.
- Bundle Worker validado sem deploy.
- Bundle Neon Node.js 24 validado.

O Worker foi empacotado com 135,64 KiB (24,99 KiB gzip). A função Neon gerou bundle Node 24 de 267 KiB. Esses testes não substituem integração com D1/Neon reais nem teste de carga.

Para executar os testes do Worker:

```sh
cd cloudflare
npm install
npm test
```

Para testar a função Argon2id:

```sh
cd neon/argon-service
npm install
npm test
npm run build
```

## Bloqueios antes de produção

1. **Provisionar Neon Function:** criar projeto separado `macchina-argon-service` no Free, implantar `argonhash` e configurar a mesma chave secreta no Neon e no Worker. Nenhum projeto existente será alterado.
2. **D1 real:** criar o banco, configurar o binding `DB`, aplicar migrations e testar FKs, batches, triggers, concorrência, backup e restauração.
3. **Reconciliação local:** incorporar o conteúdo da migration PostgreSQL local 0006 e as 37 alterações/arquivos do fechamento final. O GitHub remoto ainda não contém esse conjunto local.
4. **Troca obrigatória de senha:** conferir e portar a regra/campo `deve_trocar_senha` do fechamento local. O fluxo JavaScript ainda não aplica essa exigência.
5. **Primeiro administrador:** provisionar o usuário inicial por procedimento administrativo seguro. Não existe conta ou senha padrão nem endpoint público de bootstrap.
6. **Integração final:** testar todas as telas com Worker, D1 e Neon reais; revisar os 11 grupos de AppSec, LGPD, acessibilidade, limites e comportamento sob carga.
7. **Custo:** validar que os dois projetos permanecem em Free, sem cartão, upgrade ou cobrança. Quando uma quota Free acabar, a aplicação poderá ficar indisponível até o reset; não haverá fallback pago.

## Estado operacional

- Nenhum deploy de produção foi feito.
- Nenhum projeto Neon novo foi criado.
- Nenhum banco D1 foi criado ou alterado em conta.
- Nenhum dado real foi migrado.
- Nenhuma configuração Supabase foi tocada.
- `main` permanece preservada.
- `/api/ready` continua respondendo 503 sem binding D1.
- Esta branch ainda não é uma versão pronta para operação.
