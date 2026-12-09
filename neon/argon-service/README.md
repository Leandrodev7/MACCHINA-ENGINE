# Serviço Argon2id do MACCHINA ENGINE

Esta função isola o cálculo Argon2id do Worker Free. O Worker Free tem limite de 10 ms de CPU por requisição; Argon2id com 64 MiB, três iterações e paralelismo 4 não deve ser executado diretamente nele.

A função Neon roda em Node.js 24, com 2 GiB de memória e timeout de 15 minutos até o primeiro byte. O plano Free inclui 1 milhão de invocações, 10 active Capacity-Hours e 400 waiting Capacity-Hours por projeto. O plano Free é permanente e não exige cartão; ao atingir limites de uso, recursos Free são suspensos até a renovação, em vez de gerar cobrança por excedente.

## Contrato

Endpoint HTTPS, método POST, autenticação obrigatória:

`Authorization: Bearer <ARGON_API_KEY>`

Operações aceitas:

- `{"operation":"hash","password":"..."}` retorna PHC Argon2id.
- `{"operation":"verify","password":"...","hash":"..."}` retorna `{"valid":true|false}`.

Parâmetros fixos e compatíveis com o backend Python:

- Argon2id v=19
- memory = 65536 KiB
- iterations = 3
- parallelism = 4
- digest = 32 bytes
- salt aleatório de 16 bytes

A função não acessa nem armazena dados do usuário. Não registra senhas ou hashes em logs. A chave de serviço deve existir apenas como secret na Neon Function e no Cloudflare Worker.

## Testes e build

```sh
npm install
npm test
npm run build
```

O build gera um bundle Node.js 24 em `/tmp/macchina-argon-function/index.mjs`.

## Provisionamento futuro

1. Criar um projeto Neon separado chamado `macchina-argon-service`, no plano Free, sem tocar nos outros projetos.
2. Ligar esta pasta ao projeto e à branch principal.
3. Gerar uma chave aleatória de pelo menos 32 bytes fora do chat.
4. Fazer deploy do slug `argonhash` com a variável secreta `ARGON_API_KEY`.
5. Consultar a `invocation_url` retornada.
6. Configurar no Cloudflare Worker os secrets `ARGON_FUNCTION_URL` e `ARGON_FUNCTION_KEY`, usando a mesma chave.
7. Validar hash, login, criação de usuário e indisponibilidade do serviço antes de produção.

Não há deploy nem projeto Neon criado nesta etapa.
