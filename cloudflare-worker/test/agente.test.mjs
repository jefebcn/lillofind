// Agente d'acquisto: giro completo, permessi, importi e pagamenti una volta sola.
// Niente rete: PayPal e Resend sono finti.
import { agente, negozio, sembraCopia } from '../src/handlers/agente.js';
import { mockDb } from './mockdb.mjs';

let pass = 0, fail = 0;
const eq = (a, e, l) => { const A = JSON.stringify(a), E = JSON.stringify(e); if (A === E) pass++; else { fail++; console.error('❌ ' + l + '\n   atteso ' + E + '\n   ottenuto ' + A); } };
const nega = async (fn, code, l) => { try { await fn(); fail++; console.error('❌ ' + l + ' (nessun errore)'); } catch (e) { eq(e.code || e.message, code, l); } };

const PP = { o: {}, n: 0, incassi: 0, esito: 'COMPLETED', errore: 0 }; const mail = [];
globalThis.fetch = async (url, opts = {}) => {
  const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o, text: async () => JSON.stringify(o) });
  if (/resend/.test(url)) { mail.push(JSON.parse(opts.body)); return json({}); }
  if (/oauth2/.test(url)) return json({ access_token: 't' });
  if (/checkout\/orders$/.test(url)) { const b = JSON.parse(opts.body).purchase_units[0], id = 'PP' + (++PP.n); PP.o[id] = { id, status: 'CREATED', purchase_units: [{ custom_id: b.custom_id, amount: b.amount }] }; return json({ id, links: [{ rel: 'payer-action', href: 'https://pp.test/' + id }] }); }
  let x = url.match(/orders\/([^/]+)\/capture$/);
  if (x) { if (PP.errore) { const s = PP.errore; PP.errore = 0; return json({}, s); } const o = PP.o[x[1]]; if (o.status !== 'COMPLETED') PP.incassi++; o.status = 'COMPLETED'; o.purchase_units[0].payments = { captures: [{ id: 'CAP' + x[1], status: PP.esito, amount: o.purchase_units[0].amount }] }; return json(o); }
  x = url.match(/orders\/([^/]+)$/); if (x) return json(PP.o[x[1]]);
  return json({}, 404);
};
const kv = {}; const CATALOG = { async put(k, v) { kv[k] = v; }, async get(k) { return kv[k] ? JSON.parse(kv[k]) : null; } };
const env = { RESEND_API_KEY: 'k', ADMIN_EMAILS: 'admin@lillofind.com', CATALOG };
const envPP = { ...env, PAYPAL_CLIENT_ID: 'a', PAYPAL_CLIENT_SECRET: 'b' };
const chi = (uid, token = {}) => ({ uid, email: uid + '@x.it', token: { email: uid + '@x.it', email_verified: true, ...token } });
const mondo = (e = env) => { const db = mockDb(); const io = (uid, t) => (d) => agente(d, { env: e, db, ip: '1.1.1.1', auth: chi(uid, t) }); return { db, mario: io('mario'), luca: io('luca'), capo: io('capo', { admin: true }) }; };
const art = { nome: 'Giacca di velluto', link: 'https://item.taobao.com/item.htm?id=1', prezzoCny: 100, quantita: 2, taglia: 'L', colore: 'Marrone' };
const ind = { nome: 'Mario Rossi', via: 'Via Roma 1', cap: '47900', citta: 'Rimini', provincia: 'RN', telefono: '3331234567' };
const F = 'data:image/jpeg;base64,/9j/4AAQ';
const prezzo = { azione: 'preventivo', merce: 26, commissione: 3, consegna: 1.5, originale: true };

// 1) giro completo con bonifico
{
  const { db, mario, luca, capo } = mondo();
  const { ids: [id] } = await mario({ azione: 'crea', articoli: [{ ...art, nome: 'Giacca <b>x</b>', totale: 0.01, stato: 'pagato', uid: 'luca' }] });
  const o = () => db.D.agent_orders[id];
  eq([o().stato, o().uid, o().totale, o().nome], ['richiesto', 'mario', undefined, 'Giacca bx/b'], 'stato, utente e prezzo non li decide il cliente');
  await nega(() => mario({ azione: 'bonifico', tipo: 'ordini', ids: [id] }), 'failed-precondition', 'non si paga senza preventivo');
  await nega(() => mario({ ...prezzo, id }), 'permission-denied', 'il cliente non scrive il prezzo');
  await nega(() => mario({ azione: 'tutti' }), 'permission-denied', 'il cliente non vede tutti gli ordini');
  await nega(() => capo({ ...prezzo, id, originale: false }), 'invalid-argument', 'preventivo solo dopo il controllo sull\'articolo');
  await capo({ ...prezzo, id });
  eq([o().stato, o().totale], ['preventivo', 30.5], 'totale del preventivo');
  await nega(() => luca({ azione: 'bonifico', tipo: 'ordini', ids: [id] }), 'not-found', 'non si paga l\'ordine di un altro');
  await nega(() => luca({ azione: 'annulla', id }), 'not-found', 'non si annulla l\'ordine di un altro');
  await nega(() => luca({ azione: 'foto', id }), 'not-found', 'non si vedono le foto di un altro');
  await nega(() => capo({ azione: 'ricevuto', tipo: 'ordini', id }), 'failed-precondition', 'niente conferma senza bonifico dichiarato');
  eq(await mario({ azione: 'bonifico', tipo: 'ordini', ids: [id] }), { causale: id, totale: 30.5 }, 'causale e importo');
  eq(o().stato, 'preventivo', 'dire «ho fatto il bonifico» non vuol dire pagato');
  await nega(() => capo({ ...prezzo, id, merce: 99 }), 'failed-precondition', 'prezzo bloccato dopo il bonifico');
  await nega(() => mario({ azione: 'ricevuto', tipo: 'ordini', id }), 'permission-denied', 'il cliente non si conferma il bonifico');
  await capo({ azione: 'ricevuto', tipo: 'ordini', id });
  await nega(() => capo({ azione: 'ricevuto', tipo: 'ordini', id }), 'failed-precondition', 'bonifico confermato una volta sola');
  eq([o().stato, db.D.users.mario.lfpoints], ['pagato', 30], 'pagato, 1 € = 1 punto');
  await nega(() => capo({ azione: 'arrivo', id, peso: 1600, foto: [F] }), 'failed-precondition', 'niente salti di stato');
  await capo({ azione: 'comprato', id });
  await nega(() => capo({ azione: 'arrivo', id, peso: 1600, foto: [] }), 'invalid-argument', 'servono le foto');
  await nega(() => capo({ azione: 'arrivo', id, peso: 1600, foto: ['javascript:alert(1)'] }), 'invalid-argument', 'solo immagini vere');
  await capo({ azione: 'arrivo', id, peso: 1600, foto: [F] });
  eq((await mario({ azione: 'foto', id })).foto, [F], 'il cliente vede le sue foto');
  await nega(() => mario({ azione: 'pacco', ids: [id], indirizzo: { ...ind, cap: '12' } }), 'invalid-argument', 'CAP sbagliato');
  await nega(() => luca({ azione: 'pacco', ids: [id], indirizzo: ind }), 'not-found', 'niente pacchi con articoli altrui');
  const due = await Promise.allSettled([mario({ azione: 'pacco', ids: [id], indirizzo: ind }), mario({ azione: 'pacco', ids: [id], indirizzo: ind })]);
  eq(due.map((x) => x.status).sort(), ['fulfilled', 'rejected'], 'un articolo sta in un pacco solo');
  let pk = due.find((x) => x.status === 'fulfilled').value;
  eq(pk.totale, 22, '1,6 kg = 22 €');
  await mario({ azione: 'annullaPacco', id: pk.id });
  pk = await mario({ azione: 'pacco', ids: [id], indirizzo: ind });
  await mario({ azione: 'bonifico', tipo: 'pacco', ids: [pk.id] });
  await capo({ azione: 'ricevuto', tipo: 'pacco', id: pk.id });
  eq(await capo({ azione: 'pesa', id: pk.id, peso: 1440 }), { ok: true, daRendere: 5 }, 'pesa meno: 5 € da rendere');
  await capo({ azione: 'rimborsato', tipo: 'pacco', id: pk.id });
  await nega(() => capo({ azione: 'rimborsato', tipo: 'pacco', id: pk.id }), 'failed-precondition', 'differenza resa una volta sola');
  await nega(() => mario({ azione: 'consegnato', id: pk.id }), 'failed-precondition', 'non consegnato prima di partire');
  await capo({ azione: 'spedisci', id: pk.id, codice: 'JD0123456789' });
  await mario({ azione: 'consegnato', id: pk.id });
  const v = await mario({ azione: 'miei' });
  eq([v.pacchi.filter((p) => p.stato === 'consegnato').length, v.agente, v.punti, (await luca({ azione: 'miei' })).ordini.length], [1, false, 52, 0], 'ognuno vede solo il suo');
  eq((await capo({ azione: 'miei' })).agente, true, 'l\'agente è riconosciuto');
  eq(mail.some((x) => x.to[0] === 'mario@x.it' && /prezzo/.test(x.subject)) && mail.some((x) => x.to[0] !== 'mario@x.it'), true, 'email a cliente e agente');
}
// 2) copie, link e limiti
{
  const { mario, capo } = mondo(), prova = (x) => mario({ azione: 'crea', articoli: [{ ...art, ...x }] });
  for (const x of [{ nome: 'Scarpe replica' }, { note: 'qualità 1:1' }, { link: 'https://huskyreps.x.yupoo.com/albums/1' }]) await nega(() => prova(x), 'invalid-argument', 'copia rifiutata ' + JSON.stringify(x));
  eq([sembraCopia('Felpa preparata a mano'), sembraCopia('Maglia grigia', 'taglia 1')], [false, false], 'nomi normali accettati');
  for (const x of [{ link: 'javascript:alert(1)' }, { link: '' }, { quantita: 0 }, { quantita: 1e9 }, { prezzoCny: 'x' }]) await nega(() => prova(x), 'invalid-argument', 'dato non valido ' + JSON.stringify(x));
  await nega(() => mario({ azione: 'constructor' }), 'invalid-argument', 'azione sconosciuta');
  for (let i = 0; i < 15; i++) try { await prova({}); } catch (_) {}
  await nega(() => prova({}), 'resource-exhausted', 'limite di richieste');
  await nega(() => capo({ azione: 'articolo', nome: 'Borsa replica', prezzo: 20, peso: 300, originale: true }), 'invalid-argument', 'copie fuori dal Negozio');
}
// 3) Negozio: prezzo dal server, fornitore privato
{
  const { db, mario, capo } = mondo();
  await nega(() => mario({ azione: 'articolo', nome: 'X', prezzo: 1, peso: 1, originale: true }), 'permission-denied', 'il cliente non mette articoli');
  const { id } = await capo({ azione: 'articolo', nome: 'Felpa', link: 'https://detail.1688.com/1', prezzo: 35, peso: 800, taglie: ['M', 'L'], colori: ['Nero'], foto: [F], originale: true });
  const [p] = await negozio(env); eq([p.nome, p.prezzo, p.link], ['Felpa', 35, undefined], 'lista pubblica senza fornitore');
  await nega(() => mario({ azione: 'crea', articoli: [{ negozioId: id, quantita: 1, taglia: 'XXXL', colore: 'Nero' }] }), 'invalid-argument', 'taglia che non c\'è');
  const r = await mario({ azione: 'crea', articoli: [{ negozioId: id, quantita: 2, taglia: 'M', colore: 'Nero', prezzo: 1, totale: 1 }] });
  eq([db.D.agent_orders[r.ids[0]].stato, db.D.agent_orders[r.ids[0]].totale], ['preventivo', 70], 'prezzo del Negozio, subito da pagare');
  eq((await mario({ azione: 'miei' })).ordini[0].link, '', 'il cliente non vede il fornitore del Negozio');
  await capo({ azione: 'togliArticolo', id }); eq(await negozio(env), [], 'articolo tolto');
  // caricamento da CSV
  const riga = (n, x = {}) => ({ riga: n, codice: 'A' + n, nome: 'Felpa ' + n, prezzo: 30, peso: 700, taglie: ['M'], colori: [], foto: 'https://foto.it/' + n + '.jpg', link: 'https://fornitore.it/' + n, originale: true, ...x });
  await nega(() => mario({ azione: 'articoli', articoli: [riga(1)] }), 'permission-denied', 'il cliente non carica file');
  const c = await capo({ azione: 'articoli', articoli: [riga(2), riga(3), riga(3), riga(4, { originale: false }), riga(5, { prezzo: null }), riga(6, { nome: 'Felpa Nike' }), riga(7, { marca: 'Rossi' }), riga(8, { marca: 'Nike', nome: 'Felpa Nike', fattura: 'FT 12/2026' }), riga(9, { foto: 'https://photo.yupoo.com/x/1/small.jpg' }), riga(10, { foto: 'http://foto.it/a.jpg' }), riga(11, { foto: 'javascript:alert(1)' })] });
  eq([c.aggiunti, c.presenti, c.scartati.map((x) => x.riga)], [3, 1, [4, 5, 6, 7, 9, 10, 11]], 'CSV: entrano solo le righe giuste');
  const pub = await negozio(env); eq([pub.map((x) => x.nome), pub.some((x) => 'fattura' in x || 'link' in x)], [['Felpa 2', 'Felpa 3', 'Felpa Nike'], false], 'CSV: ordine del file, fattura e fornitore privati');
  eq((await capo({ azione: 'articoli', articoli: [riga(2), riga(3)] })).aggiunti, 0, 'stesso file due volte: niente doppioni');
  // lettura del negozio di un fornitore (Shopify, WooCommerce, non leggibile)
  const f0 = globalThis.fetch, siti = {
    'https://shop.it/collections/felpe/products.json?limit=250&page=1': { products: [
      { id: 7, title: 'Felpa liscia', handle: 'liscia', vendor: 'Shop', product_type: 'Hoodie', options: [{ name: 'Color', position: 1, values: ['Nero'] }, { name: 'Taglia', position: 2, values: ['M', 'L'] }], variants: [{ option1: 'Nero', option2: 'M', price: '20.00', grams: 600, available: true }, { option1: 'Nero', option2: 'L', price: '25.50', grams: 650, available: true }, { option1: 'Nero', option2: 'XL', price: '99', grams: 1, available: false }], images: [{ src: 'https://cdn.it/a.jpg' }] },
      { id: 8, title: 'Tee', handle: 'tee', vendor: 'Nike', options: [], variants: [{ price: '10', available: true }], images: [] },
      { id: 9, title: 'Scarpa replica', handle: 'r', vendor: '', options: [], variants: [{ price: '10', available: true }], images: [] },
      { id: 10, title: 'Finita', handle: 'f', vendor: '', options: [], variants: [{ price: '10', available: false }], images: [] }] },
    'https://shop.it/cart.js': { currency: 'EUR' },
    'https://woo.it/wp-json/wc/store/v1/products?per_page=100&page=1': [{ id: 3, name: 'Jeans &#8211; blu', permalink: 'https://woo.it/p/jeans', prices: { price: '3990', currency_minor_unit: 2, currency_code: 'EUR' }, categories: [{ name: 'Pantaloni' }], attributes: [{ name: 'Taglia', terms: [{ name: '46' }] }], images: [{ src: 'https://woo.it/j.jpg' }], is_in_stock: true }] };
  globalThis.fetch = async (u) => ({ ok: !!siti[u], text: async () => JSON.stringify(siti[u] || null) });
  const leggi = (link) => capo({ azione: 'leggiNegozio', link });
  const sh = await leggi('shop.it/collections/felpe?x=1'), a7 = sh.articoli[0];
  eq([sh.valuta, sh.altro, sh.articoli.map((x) => x.nome), a7.prezzo, a7.peso, a7.taglie, a7.colori, a7.foto, a7.link, a7.diMarca, sh.articoli[1].diMarca], ['EUR', false, ['Felpa liscia', 'Tee'], 25.5, 650, ['M', 'L'], ['Nero'], 'https://cdn.it/a.jpg', 'https://shop.it/products/liscia', false, true], 'Shopify: prezzo più alto, solo disponibili, niente repliche, marca segnalata');
  const wo = (await leggi('https://woo.it/')).articoli[0]; eq([wo.nome, wo.prezzo, wo.taglie, wo.tipo], ['Jeans – blu', 39.9, ['46'], 'Pantaloni'], 'WooCommerce');
  await nega(() => leggi('https://altro.it'), 'failed-precondition', 'negozio non leggibile');
  for (const u of ['https://husky.x.yupoo.com', 'https://best-reps.com', 'https://item.taobao.com/1', 'https://127.0.0.1/', 'https://localhost/', 'http://shop.it', 'https://shop.it:8443/', 'https://a.internal', '']) await nega(() => leggi(u), 'invalid-argument', 'link rifiutato: ' + u);
  await nega(() => mario({ azione: 'leggiNegozio', link: 'https://shop.it' }), 'permission-denied', 'il cliente non legge negozi');
  globalThis.fetch = f0;
  for (let i = 0; i < 197; i++) db.D.agent_shop['Z' + i] = { nome: 'z' }; await nega(() => capo({ azione: 'articoli', articoli: [riga(20)] }), 'invalid-argument', 'massimo 200 articoli');
}
// 4) PayPal: importo, doppio incasso, interruzioni
{
  await nega(() => mondo().mario({ azione: 'paga', tipo: 'ordini', ids: ['LFXXXXXXXX'] }), 'failed-precondition', 'PayPal spento senza chiavi');
  const { db, mario, luca, capo } = mondo(envPP);
  const nuovo = async () => { const { ids: [id] } = await mario({ azione: 'crea', articoli: [art] }); await capo({ ...prezzo, id }); return id; };
  const paga = async (id) => { const u = (await mario({ azione: 'paga', tipo: 'ordini', ids: [id] })).url.split('/').pop(); return u; };
  const a = await nuovo(), p1 = await paga(a), p2 = await paga(a);
  await nega(() => mario({ azione: 'incassa', paypalId: p1 }), 'failed-precondition', 'non approvato: niente incasso');
  PP.o[p1].status = PP.o[p2].status = 'APPROVED';
  await nega(() => luca({ azione: 'incassa', paypalId: p1 }), 'not-found', 'pagamento di un altro');
  eq((await mario({ azione: 'incassa', paypalId: p1 })).ok, true, 'incassato');
  eq((await mario({ azione: 'incassa', paypalId: p1 })).ok, true, 'ritorno ripetuto innocuo');
  await nega(() => mario({ azione: 'incassa', paypalId: p2 }), 'failed-precondition', 'secondo pagamento rifiutato');
  eq([PP.incassi, db.D.agent_orders[a].stato, db.D.users.mario.lfpoints], [1, 'pagato', 30], 'un solo incasso, punti una volta');
  const b = await nuovo(), p3 = await paga(b); PP.o[p3].status = 'APPROVED'; await capo({ ...prezzo, id: b, merce: 50 });
  await nega(() => mario({ azione: 'incassa', paypalId: p3 }), 'failed-precondition', 'prezzo cambiato: niente incasso'); eq(PP.incassi, 1, 'nessun addebito');
  const c = await nuovo(), p4 = await paga(c); PP.o[p4].status = 'APPROVED'; PP.errore = 503;
  await nega(() => mario({ azione: 'incassa', paypalId: p4 }), 'unavailable', 'PayPal cade'); eq((await mario({ azione: 'incassa', paypalId: p4 })).ok, true, 'poi riprende e completa');
  const d = await nuovo(), p5 = await paga(d); PP.o[p5].status = 'APPROVED'; PP.errore = 422;
  await nega(() => mario({ azione: 'incassa', paypalId: p5 }), 'unavailable', 'rifiutato da PayPal'); eq(!!db.D.agent_locks['paga_' + d], false, 'si può riprovare');
  PP.esito = 'PENDING'; eq((await mario({ azione: 'incassa', paypalId: p5 })).attesa, true, 'in verifica'); eq(db.D.agent_orders[d].stato, 'preventivo', 'in verifica non è pagato');
  await capo({ azione: 'ricevuto', tipo: 'ordini', id: d }); eq(db.D.agent_orders[d].stato, 'pagato', 'l\'agente conferma dopo la verifica');
}
// 5) reso
{
  const { db, mario, capo } = mondo();
  const { ids: [id] } = await mario({ azione: 'crea', articoli: [art] });
  await capo({ ...prezzo, id }); await mario({ azione: 'bonifico', tipo: 'ordini', ids: [id] }); await capo({ azione: 'ricevuto', tipo: 'ordini', id }); await capo({ azione: 'comprato', id }); await capo({ azione: 'arrivo', id, peso: 800, foto: [F] });
  await mario({ azione: 'reso', id, motivo: 'Colore sbagliato' });
  await nega(() => mario({ azione: 'pacco', ids: [id], indirizzo: ind }), 'failed-precondition', 'un reso non si spedisce');
  await capo({ azione: 'rimborsato', tipo: 'ordini', id }); await nega(() => capo({ azione: 'rimborsato', tipo: 'ordini', id }), 'failed-precondition', 'rimborso una volta sola');
  eq([db.D.agent_orders[id].stato, db.D.users.mario.lfpoints], ['rimborsato', 0], 'punti tolti col rimborso');
}
// 6) portafoglio: niente saldo negativo, niente doppi movimenti
const pronto = async (m, cl = m.mario, x = {}) => { const { ids: [id] } = await cl({ azione: 'crea', articoli: [{ ...art, ...x }] }); await m.capo({ ...prezzo, id }); return id; };
{
  const m = mondo(), { db, mario, luca, capo } = m, saldo = () => (db.D.agent_wallets.mario || {}).saldo;
  for (const importo of [5, 501, -20, 'x']) await nega(() => mario({ azione: 'ricarica', importo }), 'invalid-argument', 'ricarica non valida ' + importo);
  const { id: rc } = await mario({ azione: 'ricarica', importo: 50 });
  eq((await mario({ azione: 'miei' })).saldo, 0, 'chiedere una ricarica non dà soldi');
  await nega(() => mario({ azione: 'ricaricaArrivata', id: rc }), 'permission-denied', 'il cliente non si accredita da solo');
  const r = await Promise.allSettled([capo({ azione: 'ricaricaArrivata', id: rc }), capo({ azione: 'ricaricaArrivata', id: rc })]);
  eq([r.filter((x) => x.status === 'fulfilled').length, saldo()], [1, 50], 'ricarica accreditata una volta sola');
  const a = await pronto(m), b = await pronto(m);
  await nega(() => luca({ azione: 'pagaSaldo', tipo: 'ordini', ids: [a] }), 'not-found', 'non si paga per un altro');
  const q = await Promise.allSettled([mario({ azione: 'pagaSaldo', tipo: 'ordini', ids: [a] }), mario({ azione: 'pagaSaldo', tipo: 'ordini', ids: [b] })]);
  eq([q.filter((x) => x.status === 'fulfilled').length, saldo()], [1, 19.5], 'due pagamenti insieme: il saldo basta per uno solo');
  const pagato = db.D.agent_orders[a].stato === 'pagato' ? a : b, altro = pagato === a ? b : a;
  await nega(() => mario({ azione: 'pagaSaldo', tipo: 'ordini', ids: [altro] }), 'failed-precondition', 'saldo insufficiente');
  await nega(() => mario({ azione: 'pagaSaldo', tipo: 'ordini', ids: [pagato] }), 'failed-precondition', 'già pagato');
  // interrotto tra i soldi e lo stato: riprende senza scalare di nuovo
  db.D.agent_orders[pagato].stato = 'preventivo'; delete db.D.agent_orders[pagato].metodo;
  await mario({ azione: 'pagaSaldo', tipo: 'ordini', ids: [pagato] }); eq([saldo(), db.D.agent_orders[pagato].stato], [19.5, 'pagato'], 'ripresa senza doppio addebito');
  await capo({ azione: 'rimborsato', tipo: 'ordini', id: pagato, dove: 'portafoglio' }); eq(saldo(), 50, 'rimborso sul portafoglio');
  await nega(() => capo({ azione: 'rimborsato', tipo: 'ordini', id: pagato, dove: 'portafoglio' }), 'failed-precondition', 'rimborso una volta sola');
  const v = await mario({ azione: 'portafoglio' }); eq([v.movimenti.length, r2(v.movimenti.reduce((s, x) => s + x.importo, 0)), (await luca({ azione: 'portafoglio' })).movimenti.length], [3, 50, 0], 'i movimenti tornano con il saldo');
}
function r2(n) { return Math.round(n * 100) / 100; }
// 7) coupon e punti
{
  const m = mondo(), { db, mario, luca, capo } = m;
  await nega(() => mario({ azione: 'nuovoCoupon', codice: 'GRATIS', valore: 90, percentuale: true }), 'permission-denied', 'il cliente non crea coupon');
  await capo({ azione: 'nuovoCoupon', codice: 'ciao10', valore: 10, su: 'tutto', minimo: 20 }); await capo({ azione: 'nuovoCoupon', codice: 'SPED', valore: 50, percentuale: true, su: 'pacco' });
  const a = await pronto(m), b = await pronto(m), usa = (id, codice, chi_ = mario) => chi_({ azione: 'usaCoupon', tipo: 'ordini', id, codice });
  await nega(() => usa(a, 'SPED'), 'failed-precondition', 'coupon spedizione solo sui pacchi'); await nega(() => usa(a, 'NONCE'), 'not-found', 'codice inesistente'); await nega(() => usa(a, 'CIAO10', luca), 'not-found', 'ordine di un altro');
  eq(await usa(a, 'ciao10'), { sconto: 10 }, 'sconto applicato'); eq(db.D.agent_orders[a].totale, 20.5, 'totale scontato');
  await nega(() => usa(b, 'CIAO10'), 'failed-precondition', 'una volta per cliente'); await nega(() => usa(a, 'CIAO10'), 'failed-precondition', 'un coupon per pagamento');
  await capo({ ...prezzo, id: a, merce: 36 }); eq(db.D.agent_orders[a].totale, 30.5, 'nuovo prezzo, sconto conservato');
  await mario({ azione: 'annulla', id: a }); await usa(b, 'CIAO10'); eq(db.D.agent_orders[b].totale, 20.5, 'annullato: il coupon torna libero');
  db.D.agent_coupons.SCADUTO = { pubblico: true, valore: 5, scade: 1 }; const c = await pronto(m); await nega(() => usa(c, 'SCADUTO'), 'not-found', 'coupon scaduto');
  db.D.agent_coupons.TANTO = { pubblico: true, valore: 400, su: 'tutto' }; await usa(c, 'TANTO'); eq(db.D.agent_orders[c].totale, 1, 'mai sotto 1 €');
  db.D.users = { mario: { lfpoints: 60 }, luca: { lfpoints: 60, discountUsed: true } };
  await nega(() => mario({ azione: 'convertiPunti', punti: 150 }), 'failed-precondition', 'punti insufficienti'); await nega(() => luca({ azione: 'convertiPunti', punti: 50 }), 'failed-precondition', 'premio già usato sul sito di prima');
  const { codice } = await mario({ azione: 'convertiPunti', punti: 50 }); eq(db.D.users.mario.lfpoints, 10, 'punti scalati'); db.D.users.mario.lfpoints = 99;
  await nega(() => mario({ azione: 'convertiPunti', punti: 50 }), 'failed-precondition', 'un premio per account');
  const d = await pronto(m, luca); await nega(() => usa(d, codice, luca), 'not-found', 'il coupon dei punti è personale'); const e2 = await pronto(m); eq(await usa(e2, codice), { sconto: 5 }, '50 punti = 5 €');
}
// 8) prova pacco, inoltro, profilo, foto della richiesta
{
  const m = mondo(), { db, mario, luca, capo } = m;
  await nega(() => mario({ azione: 'inoltro', codice: 'SF123456', nome: 'Felpa', quantita: 1, valore: 30, originale: true }), 'failed-precondition', 'inoltro spento senza indirizzo');
  await nega(() => mario({ azione: 'impostazioni', magazzino: 'x' }), 'permission-denied', 'il cliente non cambia il magazzino'); await capo({ azione: 'impostazioni', magazzino: 'Via Prova 1\nGuangzhou' });
  const io = await mario({ azione: 'miei' }); eq([io.magazzino, io.codice], ['Via Prova 1\nGuangzhou', 'LF-MARIO'], 'indirizzo e codice personale');
  await nega(() => mario({ azione: 'inoltro', codice: 'SF123456', nome: 'Borsa replica', quantita: 1, valore: 30, originale: true }), 'invalid-argument', 'niente copie nemmeno in inoltro');
  const { id } = await mario({ azione: 'inoltro', codice: 'SF123456', nome: 'Felpa', quantita: 1, valore: 30, originale: true }); await capo({ azione: 'arrivo', id, peso: 900, foto: [F] });
  const p = await mario({ azione: 'pacco', ids: [id], indirizzo: ind, prova: true });
  await nega(() => mario({ azione: 'bonifico', tipo: 'pacco', ids: [p.id] }), 'failed-precondition', 'la prova non si paga ancora'); await nega(() => mario({ azione: 'provato', id: p.id, peso: 1 }), 'permission-denied', 'il peso lo scrive l\'agente');
  await capo({ azione: 'provato', id: p.id, peso: 1300 }); eq([db.D.agent_parcels[p.id].stato, db.D.agent_parcels[p.id].totale], ['dapagare', 17], 'prova pesata: prezzo vero'); await mario({ azione: 'annullaPacco', id: p.id }); eq(db.D.agent_orders[id].pacco, '', 'torna in magazzino');
  await mario({ azione: 'salvaProfilo', preferiti: [{ link: 'https://item.taobao.com/2', nome: 'Jeans' }, { negozioId: 'NG1', nome: 'Felpa' }], indirizzo: ind }); const pr = await mario({ azione: 'miei' }); eq([pr.preferiti.length, pr.indirizzo.cap, (await luca({ azione: 'miei' })).preferiti.length], [2, '47900', 0], 'preferiti e indirizzo del proprio account');
  await nega(() => mario({ azione: 'salvaProfilo', preferiti: [{ link: 'javascript:1', nome: 'x' }] }), 'invalid-argument', 'link pericoloso rifiutato');
  const x = await pronto(m, mario, { foto: [F, F] }); eq([db.D.agent_orders[x].fotoRichiesta, (await capo({ azione: 'foto', id: x })).richiesta.length], [2, 2], 'l\'agente vede le foto della richiesta');
  await nega(() => pronto(m, mario, { foto: [F, F, F, F] }), 'invalid-argument', 'massimo 3 foto per articolo'); db.D.referrals = { a: { referrer: 'mario', referred: 'z' } }; eq((await mario({ azione: 'affiliati' })).iscritti, 1, 'iscritti dal link');
}
// 9) conguagli, scadenze, domande
const dentro = async (m, id) => { await m.capo({ azione: 'comprato', id }); await m.capo({ azione: 'arrivo', id, peso: 900, foto: [F] }); };
const salda = async (m, tipo, id) => { await m.mario({ azione: 'bonifico', tipo, ids: [id] }); await m.capo({ azione: 'ricevuto', tipo, id }); };
{
  const m = mondo(envPP), { db, mario, luca, capo } = m, O = (id) => db.D.agent_orders[id], P = (id) => db.D.agent_parcels[id];
  const a = await pronto(m); await nega(() => capo({ azione: 'conguaglio', id: a, importo: 5, motivo: 'x' }), 'failed-precondition', 'conguaglio solo dopo il pagamento');
  await salda(m, 'ordini', a); await nega(() => mario({ azione: 'conguaglio', id: a, importo: 5, motivo: 'x' }), 'permission-denied', 'il conguaglio lo chiede l\'agente');
  await capo({ azione: 'conguaglio', id: a, importo: 4.5, motivo: 'Il venditore ha alzato il prezzo.' }); await nega(() => capo({ azione: 'comprato', id: a }), 'failed-precondition', 'non si compra finché non è saldato');
  const u = (await mario({ azione: 'paga', tipo: 'ordini', ids: [a] })).url.split('/').pop(); eq(PP.o[u].purchase_units[0].amount.value, '4.50', 'si paga solo la differenza'); PP.esito = 'COMPLETED'; PP.o[u].status = 'APPROVED'; await mario({ azione: 'incassa', paypalId: u });
  eq([O(a).stato, O(a).totale, O(a).merce], ['pagato', 35, 30.5], 'differenza saldata');
  await capo({ azione: 'conguaglio', id: a, importo: 1, motivo: 'Ancora' }); await salda(m, 'ordini', a); eq(O(a).totale, 36, 'secondo conguaglio possibile');
  const b = await pronto(m); await salda(m, 'ordini', b); await capo({ azione: 'conguaglio', id: b, importo: 9, motivo: 'x' }); await nega(() => luca({ azione: 'rifiutaConguaglio', id: b }), 'not-found', 'conguaglio di un altro');
  await mario({ azione: 'rifiutaConguaglio', id: b }); await capo({ azione: 'rimborsato', tipo: 'ordini', id: b, dove: 'portafoglio' }); eq(db.D.agent_wallets.mario.saldo, 30.5, 'rifiutata: riavuto quanto pagato, non di più');
  await dentro(m, a); const pk = await mario({ azione: 'pacco', ids: [a], indirizzo: ind }); eq(P(pk.id).totale, 12, '0,9 kg = 12 €'); await salda(m, 'pacco', pk.id);
  eq(await capo({ azione: 'pesa', id: pk.id, peso: 1400, misure: [30, 30, 10] }), { ok: true, differenza: 5 }, 'pesa di più: 5 €'); await nega(() => capo({ azione: 'spedisci', id: pk.id, codice: 'JD0123456789' }), 'failed-precondition', 'non parte finché non è saldato');
  await mario({ azione: 'pagaSaldo', tipo: 'pacco', ids: [pk.id] }); eq([P(pk.id).stato, P(pk.id).totale, db.D.agent_wallets.mario.saldo], ['chiuso', 17, 25.5], 'saldato dal portafoglio');
  const v = await mario({ azione: 'transazioni' }); eq([v.transazioni.length, r2(v.transazioni.reduce((s, x) => s + x.importo, 0))], [6, -83.5], 'ogni pagamento è registrato'); eq((await luca({ azione: 'transazioni' })).transazioni.length, 0, 'transazioni solo proprie');
  const c = await pronto(m); O(c).scade = 1; await nega(() => mario({ azione: 'bonifico', tipo: 'ordini', ids: [c] }), 'failed-precondition', 'prezzo scaduto dopo 72 ore'); await mario({ azione: 'rinnova', id: c }); eq(O(c).stato, 'richiesto', 'l\'agente rifà il prezzo');
  await capo({ azione: 'domanda', id: c, testo: 'Va bene in blu?' }); await nega(() => luca({ azione: 'risposta', id: c, testo: 'no' }), 'not-found', 'domanda di un altro'); await mario({ azione: 'risposta', id: c, testo: 'Sì' }); eq(O(c).risposta, 'Sì', 'risposta salvata');
}
// 10) tariffe DHL per Paese, servizi, dogana, prova a pagamento
{
  const m = mondo(), { db, mario, capo } = m, P = (id) => db.D.agent_parcels[id];
  await nega(() => capo({ azione: 'impostazioni', linee: [] }), 'invalid-argument', 'serve una tariffa'); await nega(() => capo({ azione: 'impostazioni', linee: [{ paesi: ['Italia'], base: 1, kg: 1, passo: 1, eur: 1 }] }), 'invalid-argument', 'Paese in due lettere');
  await capo({ azione: 'impostazioni', prova: 3, deposito: 90, servizi: [{ nome: 'Rinforzo', prezzo: 2.5 }], linee: [{ paesi: ['it'], base: 12, kg: 1, passo: .5, eur: 5 }, { paesi: ['FR', 'DE'], base: 18, kg: 1, passo: 1, eur: 8, divisore: 5000 }] });
  const k = JSON.parse(kv['agente:config']); eq([k.linee[0].paesi, k.deposito, k.servizi.length], [['IT'], 90, 1], 'impostazioni salvate');
  const a = await pronto(m); await salda(m, 'ordini', a); await capo({ azione: 'comprato', id: a }); await capo({ azione: 'venditoreSpedito', id: a }); await capo({ azione: 'arrivo', id: a, peso: 900, foto: [F] });
  const pk = (x) => mario({ azione: 'pacco', ids: [a], indirizzo: ind, ...x });
  await nega(() => pk({ indirizzo: { ...ind, paese: 'US' } }), 'failed-precondition', 'Paese senza tariffa');
  const { id } = await pk({ prova: true, servizi: [k.servizi[0].id, 'finto'], dichiarazione: [{ valore: 1 }], linea: 'gratis' });
  eq([P(id).totale, P(id).extra, P(id).dichiarazione], [17.5, 5.5, [{ nome: art.nome, quantita: 2, valore: 26 }]], 'servizi e prova nel conto, dogana col valore vero');
  eq('dichiarazione' in (await mario({ azione: 'miei' })).pacchi[0], false, 'la dogana la vede solo l\'agente');
  await capo({ azione: 'provato', id, peso: 1000, misure: [40, 30, 25] }); eq(P(id).totale, 57.5, 'peso volumetrico: 5 kg'); await mario({ azione: 'annullaPacco', id }); eq((await pk({ indirizzo: { ...ind, paese: 'FR' } })).totale, 18, 'tariffa della Francia'); delete kv['agente:config'];
}
// 11) prelievi, assistenza, presenza, inviti, unboxing
{
  const m = mondo(), { db, mario, luca, capo } = m, sal = (u) => (db.D.agent_wallets[u] || { saldo: 0 }).saldo; db.D.agent_wallets = { mario: { saldo: 40, n: 0 } };
  await nega(() => mario({ azione: 'preleva', importo: 20, iban: 'IT00X', intestatario: 'M' }), 'invalid-argument', 'IBAN sbagliato'); const IB = 'IT60 X054 2811 1010 0000 0123 456';
  await nega(() => mario({ azione: 'preleva', importo: 41, iban: IB, intestatario: 'M' }), 'failed-precondition', 'non si preleva più del saldo'); eq(Object.keys(db.D.agent_withdrawals || {}).length, 0, 'nessuna richiesta senza soldi');
  const { id } = await mario({ azione: 'preleva', importo: 25, iban: IB, intestatario: 'Mario' }); eq(sal('mario'), 15, 'soldi bloccati subito'); await nega(() => mario({ azione: 'prelievo', id, esito: 'no', motivo: 'x' }), 'permission-denied', 'il cliente non si riaccredita');
  const q = await Promise.allSettled([1, 2].map(() => capo({ azione: 'prelievo', id, esito: 'no', motivo: 'IBAN chiuso' }))); eq([q.filter((x) => x.status === 'fulfilled').length, sal('mario')], [1, 40], 'prelievo rifiutato: soldi indietro una volta sola');
  await mario({ azione: 'scrivi', testo: 'Ciao <b>' }); await nega(() => luca({ azione: 'rispondi', uid: 'mario', testo: 'x' }), 'permission-denied', 'solo l\'agente risponde'); await capo({ azione: 'rispondi', uid: 'mario', testo: 'Eccoci' });
  eq((await mario({ azione: 'miei' })).risposta, true, 'nuova risposta segnalata'); eq((await mario({ azione: 'chat' })).messaggi.map((x) => x.da), ['cliente', 'agente'], 'conversazione'); eq([(await mario({ azione: 'miei' })).risposta, (await luca({ azione: 'chat' })).messaggi.length], [false, 0], 'letta, e solo la propria');
  await mario({ azione: 'presenza' }); await nega(() => mario({ azione: 'presenza' }), 'failed-precondition', 'un punto al giorno'); eq(db.D.users.mario.lfpoints, 1, 'punto del giorno');
  await capo({ azione: 'impostazioni', affiliati: 5, unboxing: 3 }); db.D.referrals = { r: { referrer: 'luca', referred: 'mario' } };
  const a = await pronto(m); await salda(m, 'ordini', a); await dentro(m, a); const pk = await mario({ azione: 'pacco', ids: [a], indirizzo: ind }); await salda(m, 'pacco', pk.id); await capo({ azione: 'pesa', id: pk.id, peso: 900 }); await capo({ azione: 'spedisci', id: pk.id, codice: 'JD0123456789' });
  await nega(() => mario({ azione: 'unboxing', id: pk.id, link: 'https://x.it/1' }), 'failed-precondition', 'unboxing solo dopo la consegna'); eq(sal('luca'), 0, 'commissione solo alla consegna'); await mario({ azione: 'consegnato', id: pk.id }); eq(sal('luca'), 0.6, '5% di 12 €');
  await mario({ azione: 'unboxing', id: pk.id, link: 'https://x.it/1' }); await nega(() => mario({ azione: 'unboxing', id: pk.id, link: 'https://x.it/2' }), 'failed-precondition', 'un link per pacco'); await capo({ azione: 'valutaUnboxing', id: pk.id, esito: 'ok' }); eq(sal('mario'), 43, 'premio unboxing'); await nega(() => capo({ azione: 'valutaUnboxing', id: pk.id, esito: 'ok' }), 'failed-precondition', 'premio una volta sola');
  await capo({ azione: 'impostazioni', ricariche: false }); await nega(() => mario({ azione: 'ricarica', importo: 50 }), 'failed-precondition', 'ricariche sospese');
}
// 12) «trovalo per me»: descrizione, foto o link di un sito qualsiasi
{
  const m = mondo(), { db, mario, luca, capo } = m, O = (id) => db.D.agent_orders[id], C = (x) => mario({ azione: 'crea', articoli: [{ cerca: true, nome: 'Giacca in lana verde', quantita: 1, ...x }] });
  await nega(() => C({ nome: '' }), 'invalid-argument', 'serve una descrizione'); await nega(() => C({ nome: 'Scarpe replica 1:1' }), 'invalid-argument', 'niente copie nemmeno su richiesta'); await nega(() => C({ link: 'javascript:alert(1)' }), 'invalid-argument', 'link sicuro');
  const [id] = (await C({ link: 'https://www.zalando.it/x', budget: 60, foto: [F], prezzoCny: 1, stato: 'pagato', trovato: 'https://x.it' })).ids;
  eq([O(id).stato, O(id).cerca, O(id).budget, O(id).trovato, O(id).fotoRichiesta], ['richiesto', true, 60, undefined, 1], 'richiesta senza prezzo'); eq((await C({})).ids.length, 1, 'basta la descrizione');
  await nega(() => mario({ azione: 'bonifico', tipo: 'ordini', ids: [id] }), 'failed-precondition', 'non si paga prima del prezzo');
  const P = (x) => capo({ azione: 'preventivo', id, merce: 40, commissione: 5, originale: true, link: 'https://item.taobao.com/9', nome: 'Giacca lana verde bosco', foto: [F], ...x });
  await nega(() => P({ link: '' }), 'invalid-argument', 'l\'agente dice dove si compra'); await nega(() => P({ foto: [] }), 'invalid-argument', 'serve la foto del trovato'); await nega(() => P({ originale: false }), 'invalid-argument', 'controllo copie anche qui'); eq(O(id).stato, 'richiesto', 'nessun passo a metà');
  await P(); const v = (await mario({ azione: 'miei' })).ordini.find((x) => x.id === id); eq([v.totale, v.nome, v.proposta, 'trovato' in v], [45, 'Giacca lana verde bosco', true, false], 'il cliente vede prezzo e foto, non il fornitore');
  eq((await mario({ azione: 'foto', id })).proposta.length, 1, 'foto della proposta'); await nega(() => luca({ azione: 'foto', id }), 'not-found', 'proposta di un altro'); eq((await capo({ azione: 'tutti' })).ordini.find((x) => x.id === id).trovato, 'https://item.taobao.com/9', 'l\'agente ritrova il link');
  O(id).scade = 1; await mario({ azione: 'rinnova', id }); await P({ foto: [], link: '', merce: 42 }); eq([O(id).totale, O(id).trovato], [47, 'https://item.taobao.com/9'], 'prezzo rifatto senza ricaricare foto e link');
  await salda(m, 'ordini', id); await dentro(m, id); eq(O(id).stato, 'magazzino', 'poi segue la strada degli altri');
}
console.log(`agente: ${pass} ok, ${fail} errori`);
process.exit(fail ? 1 : 0);
