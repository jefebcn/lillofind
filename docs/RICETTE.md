# Ricette – lavori che si ripetono

`COSA | comando o script | trappole | la prossima volta`

- Importare articoli nel Negozio | admin → «Importa nel sito nuovo» (o Pannello agente → Negozio): link del negozio del fornitore (`leggiNegozio`, `cloudflare-worker/src/lib/negozio-esterno.js`) o listino CSV → anteprima → spunta → «Metti nel Negozio» (`articoli`) | si leggono solo Shopify e WooCommerce; Taobao, 1688, Weidian e Yupoo no; massimo 200 articoli in tutto; marche solo con fattura; un codice già caricato non viene aggiornato | titoli di colonna nuovi nei listini: aggiungili a `CSVH` in index.html
- Provare il sito in fretta | in `tests/smoke`: `WIDTH=390 ONLY=index.html node smoke.mjs` e, insieme, `WIDTH=1280 …` e `ONLY=prima.html …` | serve Playwright in `tests/smoke/node_modules` | lancia le tre parti in parallelo: tutto in fila supera i due minuti
- Ordine di prova sul sito vero | GitHub Actions → «Ordine di prova» (`scripts/ordine-di-prova.mjs`) | manda un paio di avvisi alla Gmail di Alex; nessun soldo si muove; cancella ogni traccia | lancialo dopo ogni modifica a `agente.js`
- Proporzioni della home | guardare le schermate a 390, 820, 1280 e 1920 (`SHOTS=1`) | sul tablet l'impaginazione è a parte | regole «proporzioni» in fondo allo stile di `index.html`
