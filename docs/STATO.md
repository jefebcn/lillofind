# Stato – LILLOFIND

Aggiornato: 2026-12-03 · restyling nero/bianco/oro e acquisto più semplice

## Dove siamo
- Shop su lillofind.shop (catalogo Yupoo + WooCommerce), backend Cloudflare Worker, Firestore gratuito.
- Nuovi colori nero / bianco / oro (PR #392): token in `theme-v3.css` e `style.css`; pulsanti neri, oro in modalità scura; testo sui pulsanti dal token `--on-led`.
- Acquisto (PR #393): taglia e colore si scelgono nella scheda prodotto e l'articolo va subito nel carrello; il carrello scrive taglia e colore.
- Spedizione di gruppo tolta dal sito. Pubblicazione Instagram ferma (scelta di Alex).
- Accesso admin: admin@lillofind.com ha il permesso admin (workflow «Accesso admin», PR #391).

## Aperto / in corso
- Restyling, chiesto da Alex: «semplifica molte zone», soprattutto su PC. Fatti colori, scheda prodotto, carrello e menu PC.
- Da fare: home più corta (su telefono ~11.000 px, 15 sezioni), meno finestre all'arrivo (benvenuto + cookie), pannello admin.
- Bot Telegram (passo 2 della ricerca per foto): aspetta il secret `TELEGRAM_BOT_TOKEN` nel Worker.
- `SICUREZZA.md` «Da fare dopo il merge», punti 1-6: da verificare con Alex.

## Prossimo passo consigliato
- Accorciare la home: unire LFPoints/Registrati/Club, togliere i doppioni; proporre ad Alex l'elenco delle sezioni prima di tagliare.

## Decisioni recenti di Alex ancora valide
- Costo zero (niente Blaze). Merge sempre dopo CI verde.
- Palette nero / bianco / oro. Niente Spedizione di gruppo. Niente post su Instagram.
- Prezzi Earhive: costo + massimo 15 $.

## Attenzione
- Lo smoke test controlla il contrasto AA: l'oro come testo su chiaro va scuro (`--led-text` #735608).
- `SHOTS=1 npm test` in tests/smoke salva lo screenshot di ogni vista in `tests/smoke/out/`: è il modo per vedere le pagine in locale.
- Firestore gratuito: le operazioni su tutto il catalogo possono finire la quota del giorno.
- Alex ha scritto una password in chat il 3/12: gli è stato chiesto di cambiarla.
