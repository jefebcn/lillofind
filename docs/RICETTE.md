# Ricette – lavori che si ripetono

`COSA | comando o script | trappole | la prossima volta`

- Importare articoli nel Negozio | admin → «Importa nel sito nuovo» (o Pannello agente → Negozio): link del negozio del fornitore (`leggiNegozio`, `cloudflare-worker/src/lib/negozio-esterno.js`) o listino CSV → anteprima → spunta → «Metti nel Negozio» (`articoli`) | si leggono solo Shopify e WooCommerce; Taobao, 1688, Weidian e Yupoo no; massimo 200 articoli in tutto; marche solo con fattura; un codice già caricato non viene aggiornato | titoli di colonna nuovi nei listini: aggiungili a `CSVH` in index.html
- Provare il sito in fretta | in `tests/smoke`: `WIDTH=390 ONLY=index.html node smoke.mjs` e, insieme, `WIDTH=1280 …` e `ONLY=prima.html …` | serve Playwright in `tests/smoke/node_modules` | lancia le tre parti in parallelo: tutto in fila supera i due minuti
