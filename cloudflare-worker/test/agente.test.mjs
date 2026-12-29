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
console.log(`agente: ${pass} ok, ${fail} errori`);
process.exit(fail ? 1 : 0);
