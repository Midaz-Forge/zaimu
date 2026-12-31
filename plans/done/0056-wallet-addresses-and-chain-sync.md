# 0056 — Endereços por rede e sincronização on-chain

Status: código concluído em 2026-12-29. Validação e aprovação do desenvolvedor pendentes.

## Decisões do usuário (2026-12-29)

- Uma conta `CRYPTO` tem vários endereços públicos, cada um em uma rede. Isso substitui a decisão do plano 0037 de manter cripto só manual.
- Tokens conhecidos são lançados direto; desconhecidos ou suspeitos de spam ficam em revisão, fora do saldo.
- Redes EVM pela Etherscan V2, com chave do servidor (`ETHERSCAN_API_KEY`, no SOPS); sem chave, Routescan onde houver.
- Todo o histórico é importado, com conciliação: um lançamento manual equivalente é vinculado, nunca duplicado.
- O plano da Etherscan vai em `ETHERSCAN_PLAN` (`free` quando ausente, `lite`, `standard`, `advanced`, `professional`) e ajusta o espaçamento das requisições; rede que só existe em plano pago aparece como sem busca automática em vez de erro (2026-12-31).
- Routescan atende as redes que ele suporta e a Etherscan (no plano configurado) não, com o crédito "Powered by Routescan.io APIs" visível na interface (2026-12-31).

## Modelo

- `CryptoAccountAddress`: conta, rede, endereço normalizado, cursor, estado da última busca e lease do worker. Único por (usuário, rede, endereço), para o mesmo saldo não ser contado em duas contas. Várias por rede são aceitas.
- `CryptoTokenDecision`: decisão do usuário por (rede, contrato): ativo correspondente ou ignorado.
- `ChainSyncRecord`: uma transação on-chain por (endereço, identidade), com snapshot, estado (`POSTED`, `LINKED`, `REVIEW`, `IGNORED`) e a transação local.

## Regras

- Nunca confiar no símbolo de um contrato: tokens falsos copiam símbolos. Um contrato só é conhecido pela decisão do usuário ou por uma lista verificada que case contrato, símbolo e nome com o catálogo.
- Quantidades são strings decimais exatas do explorer ao banco; nunca `number`.
- Entrada e saída na mesma transação viram troca; saída e entrada entre endereços do usuário viram uma única transferência; a taxa de rede é do endereço que a pagou.
- O saldo lido no explorer vira ajuste de saldo só quando diverge do razão.
- O endereço é enviado ao explorer da rede; nenhum outro dado do usuário é.
- A migração é planejada depois das de catálogo de redes e de alias de ativos.

## Limites

- Plano gratuito da Etherscan não cobre Base, Optimism, BNB Chain, Gnosis, HyperEVM, Robinhood e Arc; o plano contratado vai em `ETHERSCAN_PLAN`, que ajusta o espaçamento das requisições pelo limite de chamadas por segundo e libera as redes pagas a partir do `lite`. Onde a Etherscan não cobre a rede, Routescan atende as que ele suporta (sem chave: 2 chamadas/s e 10 mil/dia; a API compatível dele não responde por Base, Optimism, BNB, Arbitrum, Polygon, Linea nem Monad), com o crédito "Powered by Routescan.io APIs" no diálogo de endereços; Avalanche usa sempre Routescan. Rede sem fonte aceita o endereço e informa que não sincroniza.
- A chave e o plano da Etherscan estão em `backend/dev.enc.env` e nos segredos de staging e produção desde 2026-12-31 (plano `free`); a sincronização real e a taxa L1 de rollups ainda não foram validadas fora de fixtures.
- O Horizon público da Stellar guarda cerca de um ano; o que é mais antigo não é importado e o ajuste de saldo cobre a diferença.
- WETH: o embrulho mostra ETH saindo sem WETH entrando; o ajuste de saldo cobre.
- Carteiras acima de cerca de 20 mil transações em Bitcoin ou Solana falham com aviso.

## Pendências do desenvolvedor

- Validar a sincronização real com a chave da Etherscan e ajustar `ETHERSCAN_PLAN` nos ambientes se o plano contratado não for o `free`.

## Progresso

- [x] 1. Contrato dos explorers e adaptadores
- [x] 2. Schema e migração
- [x] 3. Motor, conciliação e endpoints
- [x] 4. Interface
- [x] 5. Documentação
