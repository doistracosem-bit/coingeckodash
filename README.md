# CoinGecko · Radar de mercado

Radar de mercado cripto com dados da CoinGecko. A chave da API fica no servidor (`server.js`), nunca no navegador.

## Rodar localmente
1. Copie `.env.example` para `.env` e preencha `CG_API_KEY` e `CG_PLAN` (`demo` ou `pro`).
2. `node server.js` e abra http://localhost:8765

## Publicar no Render
1. Coloque estes arquivos em um repositório no GitHub (o `.env` é ignorado pelo `.gitignore`).
2. No Render: **New → Blueprint** e escolha o repositório. O `render.yaml` cria o serviço.
3. Quando pedir, informe o valor de `CG_API_KEY`. Se a chave for do plano pago, mude `CG_PLAN` para `pro`.
4. Aguarde o deploy e abra a URL `https://gecko-pulse.onrender.com` (o nome pode variar).

Observações:
- O plano gratuito do Render adormece após ~15 min sem acesso; o primeiro acesso depois disso demora cerca de 1 minuto.
- Confira o painel da CoinGecko para saber o limite de chamadas do seu plano. O cache do servidor reduz o consumo.
- Se a chave vazar, gere outra no painel da CoinGecko e atualize a variável no Render.
