# Stato – LILLOFIND

Aggiornato: 2026-12-29 · pagina Catalogo con tutti i prodotti

## Dove siamo
- Shop su lillofind.shop (catalogo Yupoo + WooCommerce), backend Cloudflare Worker, Firestore gratuito.
- Nuovi colori nero / bianco / oro (PR #392): token in `theme-v3.css` e `style.css`; pulsanti neri, oro in modalità scura; testo sui pulsanti dal token `--on-led`.
- Acquisto (PR #393): taglia e colore si scelgono nella scheda prodotto e l'articolo va subito nel carrello; il carrello scrive taglia e colore.
- Spedizione di gruppo e LF Vault tolti dal sito (vault.html → redirect alla home in firebase.json).
- Home accorciata, con barra di ricerca in cima (suggerimenti + Invio porta allo shop): apertura, categorie, ultimi arrivi, scelti per te, marchi, LFPoints, garanzie (+ visti di recente e recensioni se ci sono). Pubblicazione Instagram ferma (scelta di Alex).
- Accesso admin: admin@lillofind.com ha il permesso admin (workflow «Accesso admin», PR #391). Negli ordini admin ogni articolo mostra Taglia e Colore (PR #397).
- Pagina «Catalogo» (`/?go=catalogo`, `openCatalog()` in index.html): tutti i prodotti, anche i ~930 sport che lo Shop normale tiene da parte (`isSportOnly`). Filtri e ricerca sono quelli dello Shop. Nessun import: il sito rinnovato usa lo stesso catalogo di prima.
- Banner «Scarica l'app FantaTitano» sotto il logo → fantatitano.site/link. Apertura con 4 foto generate in Figma (file «LILLOFIND – immagini sito») + look1, in WebP; card prodotto in Yupoo «small» (PR #398).

## Aperto / in corso
- Restyling, chiesto da Alex: «semplifica molte zone», soprattutto su PC. Fatti colori, scheda prodotto, carrello e menu PC.
- Da fare: meno finestre all'arrivo (benvenuto + cookie), pannello admin più semplice.
- Alex ha detto basta immagini nuove: non generarne altre senza che lo chieda.
- Bot Telegram (passo 2 della ricerca per foto): aspetta il secret `TELEGRAM_BOT_TOKEN` nel Worker.
- `SICUREZZA.md` «Da fare dopo il merge», punti 1-6: da verificare con Alex.

## Prossimo passo consigliato
- Chiedere ad Alex com'è la home nuova; poi finestre all'arrivo o pannello admin.

## Decisioni recenti di Alex ancora valide
- Costo zero (niente Blaze). Merge sempre dopo CI verde.
- Palette nero / bianco / oro. Niente Spedizione di gruppo né LF Vault. Niente post su Instagram.
- Prodotti di prima del rinnovo: pagina dedicata + ricerca, una volta sola (niente sincronizzazione).
- Prezzi Earhive: costo + massimo 15 $.

## Attenzione
- Il pannello admin è scuro: lì il brand è oro (override in admin.html), non il nero di style.css.
- Lo smoke test controlla il contrasto AA: l'oro come testo su chiaro va scuro (`--led-text` #735608).
- `SHOTS=1 npm test` in tests/smoke salva lo screenshot di ogni vista in `tests/smoke/out/`: è il modo per vedere le pagine in locale.
- Menu PC pieno: una voce in più sposta il logo dal centro sotto i 1450px (vedi `.nbtn-cat` in index.css).
- Firestore gratuito: le operazioni su tutto il catalogo possono finire la quota del giorno.
- Alex ha scritto una password in chat il 3/12: gli è stato chiesto di cambiarla.
