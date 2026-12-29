# Ricette – lavori che si ripetono

`COSA | comando o script | trappole | la prossima volta`

- Caricare articoli nel Negozio | admin → «Importa nel sito nuovo» (o Pannello agente → Negozio) → «Carica più articoli da un file» (azione `articoli` in `cloudflare-worker/src/handlers/agente.js`) | massimo 200 in tutto; «originale» = sì riga per riga; con una marca serve il numero di fattura; link Yupoo rifiutati; un codice già caricato non viene aggiornato | per cambiare un articolo: toglilo e ricarica il file
- Provare il sito in fretta | in `tests/smoke`: `WIDTH=390 ONLY=index.html node smoke.mjs` e, insieme, `WIDTH=1280 …` e `ONLY=prima.html …` | serve Playwright in `tests/smoke/node_modules` | lancia le tre parti in parallelo: tutto in fila supera i due minuti
