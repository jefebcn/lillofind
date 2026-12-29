# Ricette – lavori che si ripetono

COSA | comando o script | trappole | la prossima volta
---|---|---|---
Ordine di prova sul sito vero | GitHub Actions → «Ordine di prova» (`scripts/ordine-di-prova.mjs`) | manda 1-2 avvisi alla Gmail di Alex; nessun soldo si muove | lancialo dopo ogni modifica a `agente.js`
Provare la home in locale | `cd tests/smoke && ONLY=index.html WIDTH=390 SHOTS=1 npm test` (poi 1280) | le due larghezze insieme stanno in ~1 minuto | guardare anche 820 e 1920
