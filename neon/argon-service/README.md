# Serviço Argon2id do MACCHINA ENGINE

Esta função executa Argon2id fora do Cloudflare Worker. O Worker Free tem limite de 10 ms de CPU por requisição; o perfil de senha do MACCHINA usa 64 MiB, três iterações e paralelismo 4, portanto não deve ser calculado no Worker.

A função Neon roda em Node.js 24, com 2 GiB de memória e até 15 minutos até o primeiro byte. No plano Free, há 1 milhão de invocações, 10 active Capacity-Hours e 400 waiting Capacity-Hours por projeto. O plano Free não exige cartão. Ao atingir as quotas Free, o recurso é suspenso até a renovação, sem cobrança de excedente.

## Contrato

- Método: POST
- Transporte: HTTPS
- Autenticação: `Authorization: Bearer <ARGON_API_KEY>`
- `{"operation":"hash","password":"..."}` retorna `{"hash":"$argon2id$..."}`.
- `{"operation":"verify","password":"...","hash":"$argon2id$..."}` retorna `{"valid":true|false}`.

Parâmetros fixos e compatíveis com o backend Python:

- Argon2id v=19
- memory = 65536 KiB
- iterations = 3
- parallelism = 4
- digest = 32 bytes
- salt aleatório de 16 bytes

A função não acessa nem armazena dados de usuários. Não registra senhas ou hashes. A chave compartilhada existe apenas como secret na Neon Function e no Cloudflare Worker. O navegador nunca recebe essa chave.

## Testes e build local

```powershell
npm install
npm test
npm run build
```

O bundle de validação é gerado em `/tmp/macchina-argon-function/index.mjs`. O CI executa esses três passos.

## Provisionamento futuro, sem tocar nos outros projetos

1. Instalar e autenticar o CLI:
   ```powershell
   npm install -g neon@latest
   neon login
   ```
2. Na pasta `neon/argon-service`, executar `neon link`. Escolher **Create new project**, nome `macchina-argon-service`, região **AWS US East 2 (Ohio)** e plano Free. Não selecionar projetos existentes.
3. Gerar uma chave de serviço de 32 bytes e mantê-la apenas no terminal:
   ```powershell
   $env:ARGON_API_KEY = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
   ```
4. Publicar a função:
   ```powershell
   neon functions deploy argonhash --src index.js --env "ARGON_API_KEY=$env:ARGON_API_KEY" --wait
   ```
5. Consultar a URL:
   ```powershell
   neon functions get argonhash --output json
   ```
   Usar o campo `invocation_url` como `ARGON_FUNCTION_URL`.
6. Na pasta `cloudflare`, configurar os secrets interativamente:
   ```powershell
   npx wrangler secret put ARGON_FUNCTION_URL
   npx wrangler secret put ARGON_FUNCTION_KEY
   ```
   Colar a URL retornada no primeiro prompt e a mesma chave `ARGON_API_KEY` no segundo. O valor não deve ser enviado no chat nem salvo no Git.
7. Apagar a variável da sessão:
   ```powershell
   Remove-Item Env:ARGON_API_KEY
   ```

O projeto Neon ainda não foi criado e a função ainda não foi publicada. O provisionamento deve ocorrer somente depois de confirmar que o plano Free está selecionado e não há cartão ou upgrade associado.
