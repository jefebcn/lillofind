// Ordine di prova sul sito VERO: un cliente finto fa tutto il giro (richiesta,
// prezzo, pagamento, magazzino, pacco, differenza, spedizione, consegna) e alla
// fine cancella ogni traccia. Nessun soldo si muove: il bonifico viene solo
// segnato come ricevuto. Gira da GitHub Actions (ordine-di-prova.yml).
// L'agente è un accesso temporaneo creato dal service account e poi eliminato.
import fs from 'node:fs';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const API = 'https://lillofind.conti9708.workers.dev';
const KEY = fs.readFileSync(new URL('../firebase.js', import.meta.url), 'utf8').match(/apiKey:"([^"]+)"/)[1];
const FOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
initializeApp({ credential: applicationDefault(), projectId: 'lillofind-c455c' });
const auth = getAuth(), db = getFirestore(), n = Date.now().toString(36);
const CLI = 'prova-cliente-' + n, AGE = 'prova-agente-' + n, ALTRO = 'prova-altro-' + n;
// indirizzo di Resend fatto per le prove: accetta la posta e non la recapita a nessuno
const MAIL = `delivered+${n}@resend.dev`;

async function entra(uid, claims) {
  const t = await auth.createCustomToken(uid, claims);
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=' + KEY, { method: 'POST', headers: { 'content-type': 'application/json', referer: 'https://lillofind.shop/' }, body: JSON.stringify({ token: t, returnSecureToken: true }) });
  const j = await r.json(); if (!j.idToken) throw new Error('accesso non riuscito: ' + (j.error && j.error.message));
  return async (azione, dati = {}) => {
    const x = await fetch(API + '/agente', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + j.idToken, origin: 'https://lillofind.shop' }, body: JSON.stringify({ data: { azione, ...dati } }) });
    const o = await x.json(); if (o.error) throw Object.assign(new Error(azione + ': ' + o.error.message), { code: o.error.status });
    return o.result;
  };
}
let passi = 0;
const ok = (c, t, v) => { if (!c) throw new Error('✗ ' + t + (v === undefined ? '' : ' (trovato: ' + JSON.stringify(v) + ')')); passi++; console.log('✓ ' + t); };
const negato = async (f, t) => { try { await f(); } catch (e) { return ok(!!e.code, t); } ok(false, t); };
const tracce = [];

async function giro() {
  await auth.createUser({ uid: CLI, email: MAIL, emailVerified: true, displayName: 'PROVA' });
  await auth.createUser({ uid: ALTRO });
  const cliente = await entra(CLI), altro = await entra(ALTRO), agente = await entra(AGE, { admin: true });
  const O = async (id) => (await cliente('miei')).ordini.find((x) => x.id === id), P = async (id) => (await cliente('miei')).pacchi.find((x) => x.id === id);

  const { ids: [id] } = await cliente('crea', { articoli: [{ cerca: true, nome: 'PROVA giacca di lana verde', link: 'https://www.example.com/giacca', taglia: 'L', colore: 'verde', quantita: 1, budget: 60, note: 'Ordine di prova: ignoralo.', foto: [FOTO] }] });
  tracce.push(id); let o = await O(id);
  ok(o.stato === 'richiesto' && o.cerca, 'il cliente chiede un prodotto');
  await negato(() => cliente('tutti'), 'il cliente non entra nel pannello agente'); await negato(() => altro('foto', { id }), 'un altro cliente non vede l\'ordine');
  await negato(() => cliente('bonifico', { tipo: 'ordini', ids: [id] }), 'non si paga prima del prezzo');
  ok((await agente('tutti')).ordini.some((x) => x.id === id), 'l\'agente trova la richiesta nel pannello');
  await agente('preventivo', { id, merce: 30, commissione: 4, consegna: 1, nome: 'PROVA giacca lana verde', link: 'https://item.taobao.com/item.htm?id=1', foto: [FOTO], originale: true });
  o = await O(id); ok(o.stato === 'preventivo' && o.totale === 35 && o.proposta && !('trovato' in o), 'arriva il prezzo: 35 €', o.totale);
  ok((await cliente('foto', { id })).proposta.length === 1, 'il cliente vede la foto dell\'articolo trovato');
  const b = await cliente('bonifico', { tipo: 'ordini', ids: [id] }); ok(b.totale === 35 && b.causale === id, 'sceglie il bonifico, causale giusta');
  await agente('ricevuto', { tipo: 'ordini', id }); ok((await O(id)).stato === 'pagato', 'pagamento segnato come ricevuto');
  await agente('comprato', { id }); await agente('venditoreSpedito', { id }); ok((await O(id)).stato === 'viaggio', 'comprato e in viaggio verso il magazzino');
  await agente('arrivo', { id, peso: 900, foto: [FOTO] }); o = await O(id); ok(o.stato === 'magazzino' && o.pesoReale === 900, 'arrivato in magazzino, pesato e fotografato');
  const pk = await cliente('pacco', { ids: [id], indirizzo: { nome: 'PROVA', via: 'Via di Prova 1', cap: '00100', citta: 'Roma', provincia: 'RM', telefono: '0000000000', paese: 'IT' } });
  tracce.push(pk.id); let p = await P(pk.id); ok(p.spedizione === 12, 'pacco creato, 0,9 kg = 12 € di spedizione', p.spedizione);
  await cliente('bonifico', { tipo: 'pacco', ids: [pk.id] }); await agente('ricevuto', { tipo: 'pacco', id: pk.id }); ok((await P(pk.id)).stato === 'pagato', 'spedizione pagata');
  const d = await agente('pesa', { id: pk.id, peso: 1400 }); ok(d.differenza === 5, 'il pacco pesa 1,4 kg: chiesti altri 5 €', d.differenza);
  await negato(() => agente('spedisci', { id: pk.id, codice: 'PROVA123456' }), 'non parte finché la differenza non è saldata');
  await cliente('bonifico', { tipo: 'pacco', ids: [pk.id] }); await agente('ricevuto', { tipo: 'pacco', id: pk.id }); p = await P(pk.id); ok(p.stato === 'chiuso' && p.totale === 17, 'differenza saldata, pacco pronto', p.totale);
  await agente('spedisci', { id: pk.id, codice: 'PROVA123456' }); p = await P(pk.id); ok(p.stato === 'spedito' && p.codice === 'PROVA123456', 'spedito con il codice DHL');
  await cliente('consegnato', { id: pk.id }); ok((await P(pk.id)).stato === 'consegnato', 'il cliente conferma la consegna');
  const t = await cliente('transazioni'), m = await cliente('miei'), tot = t.transazioni.reduce((s, x) => s + x.importo, 0);
  ok(Math.abs(tot + 52) < 0.005, 'transazioni: 35 + 12 + 5 = 52 €', tot); ok(m.punti === 52, 'punti assegnati: 52', m.punti);
}

async function pulisci() {
  const u = [CLI, AGE, ALTRO], via = [];
  for (const c of ['orders', 'parcels', 'photos', 'pays', 'moves', 'topups', 'withdrawals', 'payments', 'coupons']) for (const x of (await db.collection('agent_' + c).where('uid', 'in', u).get()).docs) via.push(x.ref);
  for (const id of u) for (const c of ['agent_wallets', 'agent_profiles', 'agent_chat', 'agent_giorni', 'users']) via.push(db.doc(c + '/' + id));
  for (const c of ['agent_locks', 'rate_limits']) for (const r of await db.collection(c).listDocuments()) if ([...u, ...tracce].some((k) => r.id.includes(k))) via.push(r);
  for (const r of via) await r.delete();
  await auth.deleteUsers(u);
  let resti = 0; for (const c of ['agent_orders', 'agent_parcels', 'agent_photos', 'agent_pays']) resti += (await db.collection(c).where('uid', 'in', u).get()).size;
  console.log(resti ? `ATTENZIONE: ${resti} documenti di prova rimasti` : 'Pulito: nessuna traccia della prova.'); if (resti) process.exitCode = 1;
}

try { await giro(); console.log(`Ordine di prova completo: ${passi} passaggi su ${passi}.`); }
catch (e) { console.error(String(e.message)); process.exitCode = 1; }
finally { await pulisci(); }
