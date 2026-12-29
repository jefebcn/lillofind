# Stato – LILLOFIND

Aggiornato: 2026-12-29 · il nuovo LILLOFIND (agente d'acquisto) è la home

## Dove siamo
- **La home lillofind.shop è il nuovo sito** (`index.html`, scelta di Alex del 29/12). Lo shop di prima (catalogo Yupoo + WooCommerce) sta in `prima.html`: non è in Google né nel menu, serve per ordini, punti e carrelli vecchi; i link vecchi ci arrivano da soli (script in cima a `index.html`). `/agente.html` porta alla home.
- Backend Cloudflare Worker, Firestore gratuito. I punti qui sotto su colori, acquisto e home corta riguardano `prima.html`.
- Nuovi colori nero / bianco / oro (PR #392): token in `theme-v3.css` e `style.css`; pulsanti neri, oro in modalità scura; testo sui pulsanti dal token `--on-led`.
- Acquisto (PR #393): taglia e colore si scelgono nella scheda prodotto e l'articolo va subito nel carrello; il carrello scrive taglia e colore.
- Spedizione di gruppo e LF Vault tolti dal sito (vault.html → redirect alla home in firebase.json).
- Home accorciata, con barra di ricerca in cima (suggerimenti + Invio porta allo shop): apertura, categorie, ultimi arrivi, scelti per te, marchi, LFPoints, garanzie (+ visti di recente e recensioni se ci sono). Pubblicazione Instagram ferma (scelta di Alex).
- Accesso admin: Alex entra con admin@lillofind.shop (email e password; stesso account che prima era admin@lillofind.com) e vuole tenerlo admin (29/12): non toglierlo. La casella non esiste ancora: serve l'inoltro della posta su lillofind.shop. Permesso dato dal workflow «Accesso admin». Negli ordini admin ogni articolo mostra Taglia e Colore (PR #397).
- Banner «Scarica l'app FantaTitano» sotto il logo → fantatitano.site/link. Apertura con 4 foto generate in Figma (file «LILLOFIND – immagini sito») + look1, in WebP; card prodotto in Yupoo «small» (PR #398).

## Aperto / in corso
- **Nuovo sito** (richiesta di Alex del 29/12: struttura e funzioni come usfans.com, in italiano): online in home. Manca un ordine di prova pagato davvero.
- Ordini veri dal 29/12: `index.html` ↔ Worker `POST /agente` (`cloudflare-worker/src/handlers/agente.js`, collezioni `agent_*` chiuse al browser). Giro: richiesta → prezzo scritto dall'agente → pagamento → comprato → magazzino con foto → pacco → spedito. L'agente è Alex (account admin, `#/gestione`).
- Area personale come USFans (schermate di Alex del 29/12): preferiti, cronologia (sul dispositivo), prova pacco, portafoglio (ricariche con bonifico e rimborsi), coupon creati dal pannello, premi LFPoints → coupon (uno per account), inoltro pacchi (si accende scrivendo l'indirizzo in Pannello agente → Impostazioni).
- Dall'analisi USFans di Alex (PDF, 29/12): conguagli su ordine e pacco, 72 ore per pagare, domande sull'ordine, assistenza, transazioni, prelievi, livelli (gli stessi del sito), punto del giorno, commissione affiliati alla consegna, unboxing, servizi per il pacco. Regole e prezzi si cambiano in Pannello agente → Impostazioni (`lib/agente-config.js`, KV `agente:config`).
- Si spedisce SEMPRE con DHL (Alex): nessuna scelta di linea né dichiarazione doganale per il cliente; contenuto e valore veri li vede l'agente nel pannello.
- Pagamenti: bonifico con conferma a mano. PayPal è già scritto e provato, si accende con i secret `PAYPAL_CLIENT_ID` e `PAYPAL_CLIENT_SECRET` nel Worker. Carta (Stripe) non collegata qui.
- Mancano da Alex: indirizzo del magazzino, tariffe DHL fuori Italia, percentuale affiliati, giorni di deposito, prezzi dei servizi (tutto dal pannello). Da chiedere a un consulente: saldo dei clienti, IVA e dazi. Ricerca per nome/foto dentro il sito: serve un'API dei mercati, di solito a pagamento.
- «Chiedi un prodotto» (`#/richiesta`): descrizione, foto o link di qualsiasi sito; nel pannello l'agente mette link (privato), foto e prezzo. Ordini con `cerca:true`, stessa strada degli altri.
- Tariffa di spedizione: quella del sito di prima (12 € fino a 1 kg, poi 5 € ogni 0,5 kg), con tabella in Stima costi. La posta su lillofind.shop ad Alex non interessa.
- Negozio: vuoto finché Alex non aggiunge articoli dal pannello, uno alla volta o con l'import automatico da link del fornitore o listino CSV (massimo 200; ricetta in `docs/RICETTE.md`; Alex: compilare a mano è troppo lento). Niente export CSV del catalogo di prima: controllate le foto anche dei «senza marca», sono quasi tutte copie. Le copie di marchi non vi passano (catalogo di prima: 7.222 articoli da fornitori «reps», anche i «senza marca» hanno cartellini Arc'teryx, Purple, Polo). Il server le rifiuta e il prezzo parte solo dopo la conferma «non è una copia».
- Alex NON ha partita IVA (29/12): tolti da tutto il sito i dati societari falsi (S.R.L., P.IVA, REA, sede). Non rimetterli. La nuova home ha pagine sue in `#/regole/…` (privacy, cookie, termini, recesso): testo di base, da far leggere a un professionista. Prima di ordini veri serve un commercialista.
- Manca un'email di contatto funzionante: per ora ogni contatto passa dall'Assistenza del sito.
- Niente «dalla Cina» nei testi, tranne la FAQ su dogana e tasse. Colori: nero, oro acceso #ffc400, bianco. Immagini `assets/ag-*` da Higgsfield.
- «Workers Builds» di Cloudflare è rosso dal 21/12 (problema dell'account): il Worker si pubblica comunque da GitHub Actions. Serve lo screenshot dell'errore da Alex.
- Restyling, chiesto da Alex: «semplifica molte zone», soprattutto su PC. Fatti colori, scheda prodotto, carrello e menu PC.
- Da fare: meno finestre all'arrivo (benvenuto + cookie), pannello admin più semplice.
- Alex ha detto basta immagini nuove: non generarne altre senza che lo chieda.
- Bot Telegram (passo 2 della ricerca per foto): aspetta il secret `TELEGRAM_BOT_TOKEN` nel Worker.
- `SICUREZZA.md` «Da fare dopo il merge», punti 1-6: da verificare con Alex.

## Prossimo passo consigliato
- Ordine di prova vero con Alex, poi la richiesta di prodotti senza link.

## Decisioni recenti di Alex ancora valide
- Costo zero (niente Blaze). Merge sempre dopo CI verde.
- Palette nero / bianco / oro. Niente Spedizione di gruppo né LF Vault. Niente post su Instagram.
- Prezzi Earhive: costo + massimo 15 $.

## Attenzione
- Proporzioni della home: quattro impaginazioni da guardare dopo ogni modifica, telefono 390, tablet 820, PC 1280, schermo grande 1920 (regole «proporzioni» in fondo allo stile di `index.html`). La colonnina a destra sta nel margine e non deve coprire le pagine.
- Il pannello admin è scuro: lì il brand è oro (override in admin.html), non il nero di style.css.
- Lo smoke test controlla il contrasto AA: l'oro come testo su chiaro va scuro (`--led-text` #735608).
- `SHOTS=1 npm test` in tests/smoke salva lo screenshot di ogni vista in `tests/smoke/out/`: è il modo per vedere le pagine in locale.
- Firestore gratuito: le operazioni su tutto il catalogo possono finire la quota del giorno.
- Alex ha scritto una password in chat il 3/12: gli è stato chiesto di cambiarla.
