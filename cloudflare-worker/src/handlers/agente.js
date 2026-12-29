// ════════════════════════════════════════════════════════════════
// Agente d'acquisto (index.html): POST /agente { azione, … }
//
// Giro: richiesta → preventivo (l'agente controlla l'articolo e scrive il
// prezzo finito) → pagato → comprato → magazzino (peso e foto) → pacco →
// pagato → chiuso → spedito → consegnato.
// Scrive e legge SOLO questo file: agent_* non compare in firestore.rules,
// quindi dal browser quelle collezioni sono chiuse. Importi sempre dai
// documenti, mai dal cliente.
//   agent_orders/{id}   un articolo      agent_photos/{id}  foto di controllo
//   agent_parcels/{id}  un pacco         agent_shop/{id}    articoli Negozio
//   agent_locks/{id}    "una volta sola" agent_payments/{id} PayPal in corso
//   agent_wallets/{uid} saldo            agent_moves/{uid_n} movimenti
//   agent_topups/{id}   ricariche        agent_coupons/{CODICE} sconti
//   agent_profiles/{uid} preferiti e indirizzo   agent_chat/{uid} assistenza
//   agent_pays/{id}     transazioni   agent_withdrawals/{id} prelievi
// Regole e tariffe: lib/agente-config.js. Il resto delle azioni: agente-extra.js
// ════════════════════════════════════════════════════════════════
import { HttpsError } from '../lib/errors.js';
import { isAdminToken } from '../lib/auth.js';
import { limita } from '../lib/limiti.js';
import { config, costoLinea, pesoTassato, tariffa, LINEA_BASE } from '../lib/agente-config.js';
import { CLIENTE_EXTRA, AGENTE_EXTRA, TRE_GIORNI, commissioneInvito } from './agente-extra.js';
import { paypalEnabled, ppCreateOrder, ppGetOrder, ppCapture, ppSummary } from '../lib/paypal.js';
import { emailShell, escHtml, NOTIFY_EMAIL } from './checkout.js';
import { REWARDS } from './loyalty.js';
import { leggiSito } from '../lib/negozio-esterno.js';

const KV_NEGOZIO = 'agente:negozio';
const r2 = (n) => Math.round(n * 100) / 100;
const no = (msg, code = 'invalid-argument') => { throw new HttpsError(code, msg); };
const testo = (v, max) => String(v == null ? '' : v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v, min, max, msg) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) no(msg); return n; };
const nuovoId = (p) => p + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

// Copie e imitazioni di marchi: non si comprano, non si spediscono, non si vendono.
export function sembraCopia(...t) {
  return t.some((x) => /\breplic\w*|\breps?\b|reps\b|\b1\s*:\s*1\b|\baaa+\b|\bua quality\b|\bimitazion\w*|\bcontraffatt\w*|\bfake\b|\btarocc\w*/i.test(String(x || '')));
}
// Marche viste nel catalogo di prima: nel caricamento in blocco, se compaiono nel
// nome o nella marca, serve il riferimento della fattura (vedi campiArticolo).
const MARCHE = /\b(ralph lauren|polo bear|nike|jordan|adidas|yeezy|new balance|puma|vans|salomon|ami paris|balenciaga|lacoste|cartier|carhartt|supreme|north face|louis vuitton|patagonia|broken planet|golden goose|prada|miu miu|casablanca|gucci|dior|chanel|herm[eè]s|goyard|celine|burberry|versace|givenchy|saint laurent|loro piana|brunello cucinelli|zegna|margiela|moncler|canada goose|stone island|arc'?teryx|acne studios|off-white|palm angels|chrome hearts|purple brand|hellstar|corteiz|sp5der|st[uü]ssy|essentials|travis scott|barbour|tommy hilfiger|calvin klein|hugo boss|armani|diesel|dsquared2|levi'?s|lululemon|alo yoga|oakley|rapha|maap|juventus|inter|milan|barcelona|real madrid|chelsea|nba|airpods|apple)\b/i;
const NOCOPIE = 'Le copie e le imitazioni di marchi non si possono acquistare né spedire.';
function linkSicuro(u) {
  if (!u) return '';
  try { const x = new URL(String(u).slice(0, 1500)); if (x.protocol === 'https:' || x.protocol === 'http:') return x.href; } catch (_) {}
  return no('Il link dell\'articolo non è valido.');
}
function foto(l, max) {
  const a = Array.isArray(l) ? l : [];
  if (a.length > max || a.some((f) => typeof f !== 'string' || f.length > 160000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(f))) no('Foto non valide: massimo ' + max + ', in JPG o PNG.');
  return a;
}

function indirizzo(v) {
  const i = v || {}, ind = { nome: testo(i.nome, 90), via: testo(i.via, 120), cap: testo(i.cap, 10), citta: testo(i.citta, 60), provincia: testo(i.provincia, 40), telefono: testo(i.telefono, 25), paese: /^[A-Z]{2}$/.test(i.paese) ? i.paese : 'IT' };
  if (Object.values(ind).some((x) => !x) || !(ind.paese === 'IT' || ind.paese === 'SM' ? /^\d{5}$/ : /^[A-Za-z0-9 -]{3,10}$/).test(ind.cap)) no('Controlla l\'indirizzo: servono tutti i campi e un CAP valido.');
  return ind;
}

async function manda(ctx, a, oggetto, html) {
  if (!ctx.env.RESEND_API_KEY || !a) return;
  const job = fetch('https://api.resend.com/emails', { method: 'POST',
    headers: { Authorization: 'Bearer ' + ctx.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: ctx.env.RESEND_FROM || 'LilloFind <noreply@lillofind.shop>', to: [a], subject: oggetto, html: emailShell(html, oggetto) }) })
    .catch((e) => console.error('agente email', e && e.message));
  if (ctx.waitUntil) ctx.waitUntil(job); else await job;
}
const LINK = 'https://lillofind.shop/#/account/';
const alCliente = (ctx, d, oggetto, frase, dove) => manda(ctx, d.email, oggetto, `<h2>${escHtml(oggetto)}</h2><p>${escHtml(frase)}</p><p><a href="${LINK}${dove}">Apri il tuo account</a></p>`);
const allAgente = (ctx, oggetto, frase) => manda(ctx, NOTIFY_EMAIL, oggetto, `<h2>${escHtml(oggetto)}</h2><p>${escHtml(frase)}</p><p><a href="https://lillofind.shop/#/gestione">Apri il pannello agente</a></p>`);

async function leggi(ctx, col, id, mio) {
  if (typeof id !== 'string' || !/^[A-Z0-9]{4,40}$/.test(id)) no('Codice non valido.');
  const s = await ctx.db.getDoc(col, id);
  const d = s.exists ? s.data() : null;
  // stesso messaggio per "non esiste" e "non è tuo": non si scopre niente
  if (!d || (mio && d.uid !== ctx.auth.uid)) no('Non trovato.', 'not-found');
  return { ...d, id };
}
const stato = (d, ...ok) => { if (!ok.includes(d.stato)) no('Questo passaggio non è più possibile: aggiorna la pagina.', 'failed-precondition'); };
async function cambia(ctx, col, d, campi) { await ctx.db.updateDoc(col, d.id, { ...campi, aggiornato: Date.now() }); return { ok: true, stato: campi.stato || d.stato }; }

// ── Cliente ─────────────────────────────────────────────────────
async function crea(data, ctx) {
  const l = Array.isArray(data.articoli) ? data.articoli : [];
  if (!l.length || l.length > 20) no('Aggiungi da 1 a 20 articoli.');
  await limita(ctx.db, 'agente_u_' + ctx.auth.uid, 15, 3600, 'Hai inviato troppe richieste: riprova tra un\'ora.');
  await limita(ctx.db, 'agente_ip_' + ctx.ip, 40, 3600, 'Troppe richieste da questa rete: riprova tra un\'ora.');
  const docs = [], figure = []; let nf = 0;
  for (const a of l) {
    const base = { uid: ctx.auth.uid, email: String(ctx.auth.email || ''), quantita: Math.trunc(num(a.quantita, 1, 99, 'La quantità va da 1 a 99.')),
      taglia: testo(a.taglia, 30), colore: testo(a.colore, 40), note: testo(a.note, 500), creato: Date.now(), aggiornato: Date.now() };
    if (a.negozioId) {
      const s = /^[A-Z0-9]{4,40}$/.test(a.negozioId) ? await ctx.db.getDoc('agent_shop', a.negozioId) : { exists: false };
      if (!s.exists) no('Un articolo del Negozio non è più disponibile: toglilo dal carrello.', 'failed-precondition');
      const p = s.data();
      if (!p.taglie.includes(base.taglia) || (p.colori.length && !p.colori.includes(base.colore))) no('Scegli taglia e colore tra quelli disponibili.');
      docs.push({ ...base, nome: p.nome, link: p.link || '', negozioId: a.negozioId, peso: p.peso, stato: 'preventivo', totale: r2(p.prezzo * base.quantita), merce: r2(p.prezzo * base.quantita), commissione: 0, consegna: 0, scade: Date.now() + TRE_GIORNI });
    } else if (a.cerca === true) {
      // «Trovalo per me»: descrizione, foto o link di un sito qualsiasi. L'articolo lo trova l'agente.
      const nome = testo(a.nome, 120), link = linkSicuro(a.link), f = foto(a.foto, 3); nf += f.length;
      if (!nome) no('Scrivi cosa cerchi.'); if (nf > 12) no('Troppe foto in una richiesta sola: massimo 12.');
      if (sembraCopia(nome, base.note, link)) no(NOCOPIE);
      docs.push({ ...base, nome, link, cerca: true, budget: a.budget ? r2(num(a.budget, 1, 20000, 'Controlla quanto vuoi spendere.')) : 0, stato: 'richiesto' });
      if (f.length) { docs[docs.length - 1].fotoRichiesta = f.length; figure[docs.length - 1] = f; }
    } else {
      const nome = testo(a.nome, 120), link = linkSicuro(a.link);
      if (!nome || !link) no('Ogni articolo ha bisogno di nome e link.');
      if (sembraCopia(nome, base.note, link)) no(NOCOPIE);
      docs.push({ ...base, nome, link, prezzoCny: num(a.prezzoCny, 0.01, 200000, 'Controlla il prezzo in yuan.'), stato: 'richiesto' });
      const f = foto(a.foto, 3); nf += f.length; if (nf > 12) no('Troppe foto in una richiesta sola: massimo 12.');
      if (f.length) { docs[docs.length - 1].fotoRichiesta = f.length; figure[docs.length - 1] = f; }
    }
  }
  const out = docs.map((d) => ({ collection: 'agent_orders', id: nuovoId('LF'), fields: d, mustNotExist: true }));
  await ctx.db.createAtomic([...out, ...out.flatMap((o, i) => (figure[i] ? [{ collection: 'agent_photos', id: o.id, fields: { uid: ctx.auth.uid, richiesta: figure[i], foto: [] } }] : []))]);
  await allAgente(ctx, docs.every((d) => d.cerca) ? 'Un cliente cerca un prodotto' : 'Nuova richiesta: ' + out.length + (out.length === 1 ? ' articolo' : ' articoli'), docs.map((d) => d.nome + ' ×' + d.quantita).join(', '));
  return { ids: out.map((x) => x.id) };
}

// dove l'agente ha trovato l'articolo resta privato, come il fornitore del Negozio
const perCliente = ({ uid, dichiarazione, trovato, ...d }) => (d.negozioId ? { ...d, link: '' } : d); // il fornitore del Negozio resta privato
async function miei(_d, ctx) {
  const w = { where: [['uid', '==', ctx.auth.uid]], limit: 300 };
  const [o, p, u, b, pr, c, ch, gi] = await Promise.all([ctx.db.runQuery('agent_orders', w), ctx.db.runQuery('agent_parcels', w), ctx.db.getDoc('users', ctx.auth.uid), ctx.db.getDoc('agent_wallets', ctx.auth.uid), ctx.db.getDoc('agent_profiles', ctx.auth.uid), config(ctx.env), ctx.db.getDoc('agent_chat', ctx.auth.uid), ctx.db.getDoc('agent_giorni', ctx.auth.uid)]);
  const rec = (a, b) => (b.creato || 0) - (a.creato || 0), ud = u.exists ? u.data() : {};
  return { ordini: o.map(perCliente).sort(rec), pacchi: p.map(perCliente).sort(rec), punti: Number(ud.lfpoints) || 0, saldo: b.exists ? b.data().saldo : 0, preferiti: (pr.exists && pr.data().preferiti) || [], indirizzo: (pr.exists && pr.data().indirizzo) || null, speso: (pr.exists && pr.data().speso) || 0,
    risposta: ch.exists && ch.data().perCliente === true, oggi: gi.exists && gi.data().ultimo === new Date().toISOString().slice(0, 10).replace(/-/g, ''),
    magazzino: c.magazzino || '', codice: 'LF-' + ctx.auth.uid.slice(0, 6).toUpperCase(), paypal: paypalEnabled(ctx.env), agente: isAdminToken(ctx.auth.token, ctx.env) };
}
async function fotoDi(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id, !isAdminToken(ctx.auth.token, ctx.env));
  const [s, p] = await Promise.all([ctx.db.getDoc('agent_photos', data.id), d.proposta ? ctx.db.getDoc('agent_photos', 'P' + data.id) : { exists: false }]);
  const f = s.exists ? s.data() : {};
  return { foto: f.foto || [], richiesta: f.richiesta || [], proposta: p.exists ? p.data().foto : [] };
}
async function annulla(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id, true);
  stato(d, 'richiesto', 'preventivo');
  if (d.metodo) no('Hai già indicato il bonifico: scrivici per annullare.', 'failed-precondition');
  if (d.coupon) await ctx.db.deleteDoc('agent_locks', 'coupon_' + d.coupon + '_' + d.uid);
  return cambia(ctx, 'agent_orders', d, { stato: 'annullato' });
}
async function reso(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id, true);
  stato(d, 'magazzino');
  if (d.pacco) no('L\'articolo è già in un pacco.', 'failed-precondition');
  const motivo = testo(data.motivo, 300); if (!motivo) no('Scrivi cosa non va.');
  await allAgente(ctx, 'Reso richiesto: ' + d.id, d.nome + ' — ' + motivo);
  return cambia(ctx, 'agent_orders', d, { stato: 'reso', motivo });
}

async function pacco(data, ctx) {
  const ids = [...new Set(Array.isArray(data.ids) ? data.ids : [])];
  if (!ids.length || ids.length > 30) no('Scegli gli articoli da spedire.');
  const ind = indirizzo(data.indirizzo), prova = data.prova === true, c = await config(ctx.env);
  const linea = tariffa(c, ind.paese) || no('Per ora non spediamo in questo Paese.', 'failed-precondition');
  const servizi = c.servizi.filter((x) => (Array.isArray(data.servizi) ? data.servizi : []).includes(x.id));
  const l = [];
  for (const id of ids) { const d = await leggi(ctx, 'agent_orders', id, true); stato(d, 'magazzino'); if (d.pacco) no('«' + d.nome + '» è già in un pacco.', 'failed-precondition'); l.push(d); }
  const peso = l.reduce((s, d) => s + d.pesoReale, 0), id = nuovoId('PK');
  const spedizione = costoLinea(linea, peso), extra = r2(servizi.reduce((s, x) => s + x.prezzo, 0) + (prova ? c.prova : 0));
  const fields = { uid: ctx.auth.uid, email: String(ctx.auth.email || ''), ordini: ids, linea, spedizione, extra, servizi: [...servizi, ...(prova && c.prova ? [{ id: 'PROVA', nome: 'Prova pacco', prezzo: c.prova }] : [])],
    // per la dogana: contenuto e valori veri, presi da quanto è stato pagato. Li vede solo l'agente.
    dichiarazione: l.map((d) => ({ nome: d.nome, quantita: d.quantita, valore: d.inoltro ? d.valore : d.merce })), nomi: l.map((d) => d.nome + ' ×' + d.quantita), peso, totale: r2(spedizione + extra), scade: prova ? 0 : Date.now() + TRE_GIORNI,
    note: testo(data.note, 400), indirizzo: ind, stato: prova ? 'prova' : 'dapagare', creato: Date.now(), aggiornato: Date.now() };
  // il blocco impedisce che due richieste insieme mettano lo stesso articolo in due pacchi
  try { await ctx.db.createAtomic([{ collection: 'agent_parcels', id, fields, mustNotExist: true }, ...ids.map((x) => ({ collection: 'agent_locks', id: 'pacco_' + x, fields: { pacco: id }, mustNotExist: true }))]); }
  catch (e) { if (e.code === 'already-exists') no('Uno degli articoli è già in un altro pacco.', 'failed-precondition'); throw e; }
  await ctx.db.commitUpdates(ids.map((x) => ({ collection: 'agent_orders', id: x, fields: { pacco: id } })));
  if (prova) await allAgente(ctx, 'Prova pacco richiesta: ' + id, fields.nomi.join(', '));
  return { id, totale: fields.totale };
}
async function annullaPacco(data, ctx) {
  const p = await leggi(ctx, 'agent_parcels', data.id, true);
  stato(p, 'dapagare', 'prova');
  if (p.metodo) no('Hai già indicato il bonifico: scrivici per annullare.', 'failed-precondition');
  const r = await cambia(ctx, 'agent_parcels', p, { stato: 'annullato' });
  await ctx.db.commitUpdates(p.ordini.map((x) => ({ collection: 'agent_orders', id: x, fields: { pacco: '' } })));
  for (const x of p.ordini) await ctx.db.deleteDoc('agent_locks', 'pacco_' + x);
  if (p.coupon) await ctx.db.deleteDoc('agent_locks', 'coupon_' + p.coupon + '_' + p.uid);
  return r;
}
async function consegnato(data, ctx) {
  const p = await leggi(ctx, 'agent_parcels', data.id, true);
  stato(p, 'spedito');
  try { await commissioneInvito(ctx, p); } catch (e) { console.error('agente commissione', e && e.message); }
  return cambia(ctx, 'agent_parcels', p, { stato: 'consegnato' });
}

// ── Pagamenti ───────────────────────────────────────────────────
const COL = { ordini: 'agent_orders', pacco: 'agent_parcels' }, ATTESA = { ordini: 'preventivo', pacco: 'dapagare' };
// Una voce si paga una volta al prezzo pieno e, se serve, un'altra per ogni
// conguaglio: ogni pagamento ha il suo blocco.
const inAttesa = (tipo, d) => d.stato === ATTESA[tipo] || d.stato === 'conguaglio';
const dovuto = (d) => (d.stato === 'conguaglio' ? d.differenza : d.totale);
const blocco = (d) => 'paga_' + d.id + (d.stato === 'conguaglio' ? '_c' + d.nc : '');
async function daPagare(tipo, ids, ctx, uid) {
  if (!COL[tipo]) no('Pagamento non valido.');
  const u = [...new Set(Array.isArray(ids) ? ids : [])];
  if (!u.length || u.length > 20 || (tipo === 'pacco' && u.length !== 1)) no('Pagamento non valido.');
  const l = [];
  for (const id of u) {
    const d = await leggi(ctx, COL[tipo], id, false); if (uid && d.uid !== uid) no('Non trovato.', 'not-found'); stato(d, ATTESA[tipo], 'conguaglio');
    if (uid && d.stato !== 'conguaglio' && !d.metodo && d.scade && d.scade < Date.now()) no('Il prezzo è scaduto: chiedine uno nuovo.', 'failed-precondition');
    l.push(d);
  }
  return { l, totale: r2(l.reduce((s, d) => s + dovuto(d), 0)) };
}
async function registra(ctx, d, importo, metodo, frase) {
  try { await ctx.db.setDoc('agent_pays', nuovoId('TR'), { uid: d.uid, rif: d.id, importo, metodo, testo: frase, creato: Date.now() }); } catch (e) { console.error('agente transazione', e && e.message); }
}
async function segnaPagati(tipo, l, metodo, ctx, extra = {}) {
  await ctx.db.commitUpdates(l.map((d) => ({ collection: COL[tipo], id: d.id, fields: { stato: d.stato === 'conguaglio' && tipo === 'pacco' ? 'chiuso' : 'pagato', metodo, pagato: Date.now(), aggiornato: Date.now(), ...(d.stato === 'conguaglio' ? { totale: r2(d.totale + d.differenza), differenza: 0, ...(tipo === 'ordini' ? { merce: r2((d.merce || 0) + d.differenza) } : {}) } : {}), ...extra } })));
  const tot = r2(l.reduce((s, d) => s + dovuto(d), 0));
  for (const d of l) await registra(ctx, d, -dovuto(d), metodo, d.stato === 'conguaglio' ? 'Differenza' : tipo === 'pacco' ? 'Spedizione' : d.nome);
  try { await ctx.db.increment('users', l[0].uid, 'lfpoints', Math.floor(tot)); await ctx.db.increment('agent_profiles', l[0].uid, 'speso', tot); } catch (e) { console.error('agente punti', e && e.message); }
}
async function bonifico(data, ctx) {
  const { l, totale } = await daPagare(data.tipo, data.ids, ctx, ctx.auth.uid);
  const causale = l[0].id;
  await ctx.db.commitUpdates(l.map((d) => ({ collection: COL[data.tipo], id: d.id, fields: { metodo: 'bonifico', causale, aggiornato: Date.now() } })));
  await allAgente(ctx, 'Bonifico in arrivo: €' + totale.toFixed(2), 'Causale ' + causale + ' da ' + (ctx.auth.email || 'cliente'));
  return { causale, totale };
}
async function paga(data, ctx) {
  if (!paypalEnabled(ctx.env)) no('PayPal non è ancora attivo: usa il bonifico.', 'failed-precondition');
  const { l, totale } = await daPagare(data.tipo, data.ids, ctx, ctx.auth.uid);
  const back = 'https://lillofind.shop/';
  let c;
  try { c = await ppCreateOrder(ctx.env, { total: totale, uid: ctx.auth.uid, ref: l[0].id, returnUrl: back + '?paypal=ok', cancelUrl: back + '?paypal=no' }); }
  catch (e) { console.error('agente paypal', e && e.message); no('PayPal non risponde: riprova tra poco o usa il bonifico.', 'unavailable'); }
  await ctx.db.setDoc('agent_payments', c.id, { uid: ctx.auth.uid, tipo: data.tipo, ids: l.map((d) => d.id), blocchi: l.map(blocco), totale, fatto: false, creato: Date.now() });
  return { url: c.approveUrl };
}
async function incassa(data, ctx) {
  const id = String(data.paypalId || '');
  if (!/^[A-Z0-9]{3,64}$/i.test(id)) no('Pagamento non valido.');
  const s = await ctx.db.getDoc('agent_payments', id), p = s.exists ? s.data() : null;
  if (!p || p.uid !== ctx.auth.uid) no('Pagamento non trovato.', 'not-found');
  if (p.fatto) return { ok: true, tipo: p.tipo };
  // Prima si blocca ogni voce, poi si incassa: due pagamenti per la stessa cosa
  // non possono passare entrambi. Il blocco ricorda il pagamento, così un
  // secondo tentativo dopo un'interruzione riprende invece di fallire.
  const lock = p.blocchi, presi = await ctx.db.getMany('agent_locks', lock);
  const miei_ = presi.every((x) => x.exists && x.data().paypal === id);
  let l;
  if (!miei_) {
    const q = await daPagare(p.tipo, p.ids, ctx, ctx.auth.uid); l = q.l;
    if (q.totale !== p.totale) no('Il prezzo è cambiato: torna all\'ordine e paga di nuovo. Non ti è stato addebitato nulla.', 'failed-precondition');
    const i = ppSummary(await ppGetOrder(ctx.env, id));
    if (i.uid !== ctx.auth.uid || i.currency !== 'EUR' || i.value !== p.totale) no('Importo PayPal non corrispondente.', 'failed-precondition');
    if (i.status !== 'APPROVED') no('Il pagamento non è stato confermato su PayPal.', 'failed-precondition');
    try { await ctx.db.createAtomic(lock.map((x) => ({ collection: 'agent_locks', id: x, fields: { paypal: id }, mustNotExist: true }))); }
    catch (e) { if (e.code === 'already-exists') no('È già in corso un pagamento per questo ordine.', 'failed-precondition'); throw e; }
  } else l = (await ctx.db.getMany(COL[p.tipo], p.ids)).map((x) => ({ ...x.data(), id: x.id }));
  let c;
  try { c = ppSummary(await ppCapture(ctx.env, id)); }
  catch (e) {
    console.error('agente incasso', e && e.message);
    // rifiutato da PayPal (4xx): niente incasso, si può riprovare. Altrimenti il blocco resta e si riprende.
    if (/PayPal capture 4\d\d/.test(String(e && e.message))) for (const x of lock) await ctx.db.deleteDoc('agent_locks', x);
    no('PayPal non ha completato il pagamento: ricarica la pagina per riprovare.', 'unavailable');
  }
  if (c.captureStatus !== 'COMPLETED') {
    await allAgente(ctx, 'PayPal in verifica: €' + p.totale.toFixed(2), 'Pagamento ' + id + ' ancora in verifica. Quando arriva, segna come pagato: ' + p.ids.join(', '));
    await ctx.db.commitUpdates(p.ids.map((x) => ({ collection: COL[p.tipo], id: x, fields: { metodo: 'paypal in verifica' } })));
    return { ok: false, attesa: true, tipo: p.tipo };
  }
  const nuovi = l.filter((d) => inAttesa(p.tipo, d));
  if (nuovi.length) await segnaPagati(p.tipo, nuovi, 'paypal', ctx, { paypal: c.captureId });
  await ctx.db.updateDoc('agent_payments', id, { fatto: true, incasso: c.captureId });
  await allAgente(ctx, 'Pagato con PayPal: €' + p.totale.toFixed(2), p.ids.join(', '));
  return { ok: true, tipo: p.tipo };
}

// ── Portafoglio ─────────────────────────────────────────────────
// Ogni movimento ha un numero progressivo che non può esistere due volte: se
// due richieste leggono lo stesso saldo, una sola passa e l'altra rilegge.
// `blocchi` entrano nello stesso commit: soldi e "già fatto" vanno insieme.
async function muovi(ctx, uid, importo, frase, blocchi = [], altri = [], campi = {}) {
  for (let t = 0; t < 5; t++) {
    const s = await ctx.db.getDoc('agent_wallets', uid), d = s.exists ? s.data() : { saldo: 0, n: 0 };
    const saldo = r2(d.saldo + importo), n = d.n + 1;
    if (saldo < 0) no('Il saldo non basta: ricarica o scegli un altro pagamento.', 'failed-precondition');
    try {
      await ctx.db.createAtomic([{ collection: 'agent_wallets', id: uid, fields: { saldo, n } },
        { collection: 'agent_moves', id: uid + '_' + n, fields: { uid, importo, saldo, testo: frase, creato: Date.now(), ...campi }, mustNotExist: true }, ...altri,
        ...blocchi.map((id) => ({ collection: 'agent_locks', id, fields: { portafoglio: true }, mustNotExist: true }))]);
      return saldo;
    } catch (e) {
      if (e.code !== 'already-exists') throw e;
      if ((await ctx.db.getMany('agent_locks', blocchi.length ? blocchi : ['_'])).some((x) => x.exists)) no('Questo passaggio è già stato fatto: aggiorna la pagina.', 'failed-precondition');
    }
  }
  return no('Troppe operazioni insieme: riprova tra un momento.', 'unavailable');
}
async function portafoglio(_d, ctx) {
  const w = { where: [['uid', '==', ctx.auth.uid]], limit: 200 };
  const [m, t] = await Promise.all([ctx.db.runQuery('agent_moves', w), ctx.db.runQuery('agent_topups', w)]);
  return { movimenti: m.map(({ uid, ...x }) => x).sort((a, b) => b.creato - a.creato), ricariche: t.filter((x) => x.stato === 'attesa').map(({ uid, ...x }) => x) };
}
async function ricarica(data, ctx) {
  if ((await config(ctx.env)).ricariche !== true) no('Le ricariche sono sospese.', 'failed-precondition');
  const importo = r2(num(data.importo, 10, 500, 'Puoi ricaricare da 10 a 500 €.')), id = nuovoId('RC');
  await limita(ctx.db, 'agente_ric_' + ctx.auth.uid, 5, 86400, 'Hai già chiesto 5 ricariche oggi.');
  await ctx.db.setDoc('agent_topups', id, { uid: ctx.auth.uid, email: String(ctx.auth.email || ''), importo, stato: 'attesa', creato: Date.now() });
  await allAgente(ctx, 'Ricarica in arrivo: €' + importo.toFixed(2), 'Causale ' + id + ' da ' + (ctx.auth.email || 'cliente'));
  return { id, importo };
}
async function annullaRicarica(data, ctx) {
  const t = await leggi(ctx, 'agent_topups', data.id, true); stato(t, 'attesa');
  return cambia(ctx, 'agent_topups', t, { stato: 'annullata' });
}
async function pagaSaldo(data, ctx) {
  const { l, totale } = await daPagare(data.tipo, data.ids, ctx, ctx.auth.uid);
  if (l.some((d) => d.metodo)) no('Hai già scelto un altro pagamento per questo ordine: scrivici per cambiarlo.', 'failed-precondition');
  const lock = l.map(blocco), presi = await ctx.db.getMany('agent_locks', lock);
  // già scalato ma interrotto prima di segnarlo: si completa senza riprendere i soldi
  if (!presi.every((x) => x.exists && x.data().portafoglio === true)) await muovi(ctx, ctx.auth.uid, -totale, (data.tipo === 'pacco' ? 'Spedizione ' : 'Ordine ') + l.map((d) => d.id).join(', '), lock);
  await segnaPagati(data.tipo, l, 'portafoglio', ctx);
  await allAgente(ctx, 'Pagato dal portafoglio: €' + totale.toFixed(2), l.map((d) => d.id).join(', '));
  return { ok: true };
}

// ── Coupon e punti ──────────────────────────────────────────────
const valido = (c) => !c.scade || c.scade > Date.now();
async function coupon(_d, ctx) {
  const [m, p] = await Promise.all([ctx.db.runQuery('agent_coupons', { where: [['uid', '==', ctx.auth.uid]], limit: 50 }), ctx.db.runQuery('agent_coupons', { where: [['pubblico', '==', true]], limit: 50 })]);
  const l = [...m, ...p].filter(valido), u = l.length ? await ctx.db.getMany('agent_locks', l.map((c) => 'coupon_' + c.id + '_' + ctx.auth.uid)) : [];
  const pr = await ctx.db.getDoc('agent_locks', 'premio_' + ctx.auth.uid), us = await ctx.db.getDoc('users', ctx.auth.uid), ud = us.exists ? us.data() : {};
  return { coupon: l.map(({ uid, ...c }, i) => ({ ...c, usato: u[i].exists })), premi: pr.exists || ud.discountUsed === true || ud.activeReward ? [] : REWARDS.map((x) => ({ punti: x.pts, sconto: x.label })) };
}
async function usaCoupon(data, ctx) {
  const codice = String(data.codice || '').trim().toUpperCase(); if (!/^[A-Z0-9]{4,20}$/.test(codice)) no('Controlla il codice del coupon.');
  const col = COL[data.tipo] || no('Coupon non valido.'), d = await leggi(ctx, col, data.id, true); stato(d, ATTESA[data.tipo]);
  if (d.metodo || d.coupon) no(d.coupon ? 'C\'è già un coupon su questo pagamento.' : 'Hai già scelto come pagare.', 'failed-precondition');
  const s = await ctx.db.getDoc('agent_coupons', codice), c = s.exists ? s.data() : null;
  if (!c || !valido(c) || (c.uid ? c.uid !== ctx.auth.uid : c.pubblico !== true)) no('Questo coupon non esiste o è scaduto.', 'not-found');
  if (c.su === 'pacco' && data.tipo !== 'pacco') no('Questo coupon vale solo sulla spedizione.', 'failed-precondition');
  if (d.totale < (c.minimo || 0)) no('Questo coupon vale da ' + c.minimo + ' € in su.', 'failed-precondition');
  const sconto = r2(Math.min(d.totale - 1, c.percentuale ? d.totale * c.valore / 100 : c.valore)); if (!(sconto > 0)) no('Questo importo è troppo basso per un coupon.', 'failed-precondition');
  try { await ctx.db.createAtomic([{ collection: 'agent_locks', id: 'coupon_' + codice + '_' + ctx.auth.uid, fields: { su: d.id }, mustNotExist: true }]); }
  catch (e) { if (e.code === 'already-exists') no('Hai già usato questo coupon.', 'failed-precondition'); throw e; }
  await cambia(ctx, col, d, { coupon: codice, sconto, totale: r2(d.totale - sconto) });
  return { sconto };
}
// I premi LFPoints del sito diventano un coupon personale. Uno per account, come prima.
async function convertiPunti(data, ctx) {
  const p = REWARDS.find((x) => x.pts === Number(data.punti)) || no('Premio non valido.');
  const u = await ctx.db.getDoc('users', ctx.auth.uid), d = u.exists ? u.data() : {};
  if (d.discountUsed === true || d.activeReward) no('Hai già usato il tuo premio: è uno per account.', 'failed-precondition');
  if ((Number(d.lfpoints) || 0) < p.pts) no('Ti mancano dei punti per questo premio.', 'failed-precondition');
  const codice = nuovoId('LFP');
  try { await ctx.db.createAtomic([{ collection: 'agent_locks', id: 'premio_' + ctx.auth.uid, fields: { codice }, mustNotExist: true },
    { collection: 'agent_coupons', id: codice, fields: { uid: ctx.auth.uid, valore: p.val, percentuale: p.type === 'percentuale', su: 'tutto', minimo: 0, scade: 0, creato: Date.now() }, mustNotExist: true }]); }
  catch (e) { if (e.code === 'already-exists') no('Hai già usato il tuo premio: è uno per account.', 'failed-precondition'); throw e; }
  await ctx.db.increment('users', ctx.auth.uid, 'lfpoints', -p.pts);
  return { codice };
}

// ── Profilo, inoltro, affiliati ─────────────────────────────────
async function salvaProfilo(data, ctx) {
  const s = await ctx.db.getDoc('agent_profiles', ctx.auth.uid), d = s.exists ? s.data() : {};
  if (data.indirizzo) d.indirizzo = indirizzo(data.indirizzo);
  if (Array.isArray(data.preferiti)) d.preferiti = data.preferiti.slice(0, 60).map((x) => (x && x.negozioId ? { negozioId: testo(x.negozioId, 40), nome: testo(x.nome, 120) } : { link: linkSicuro(x && x.link), nome: testo(x && x.nome, 120) })).filter((x) => x.nome && (x.negozioId || x.link));
  await ctx.db.setDoc('agent_profiles', ctx.auth.uid, d);
  return { ok: true };
}
async function inoltro(data, ctx) {
  if (!(await config(ctx.env)).magazzino) no('L\'inoltro pacchi non è ancora attivo.', 'failed-precondition');
  await limita(ctx.db, 'agente_ino_' + ctx.auth.uid, 20, 86400, 'Hai registrato troppi pacchi oggi.');
  const codice = testo(data.codice, 40).replace(/[^A-Za-z0-9-]/g, ''), nome = testo(data.nome, 120);
  if (codice.length < 6) no('Scrivi il codice di spedizione.'); if (!nome) no('Scrivi cosa c\'è nel pacco.');
  if (sembraCopia(nome)) no(NOCOPIE); if (data.originale !== true) no('Conferma che il contenuto si può spedire.');
  const valore = r2(num(data.valore, 0.5, 20000, 'Scrivi quanto hai pagato la merce: serve per la dogana.'));
  const id = nuovoId('IN');
  await ctx.db.createAtomic([{ collection: 'agent_orders', id, mustNotExist: true, fields: { uid: ctx.auth.uid, email: String(ctx.auth.email || ''), inoltro: codice, nome, link: '', quantita: Math.trunc(num(data.quantita, 1, 99, 'La quantità va da 1 a 99.')), taglia: '', colore: '', note: '', valore, stato: 'viaggio', totale: 0, creato: Date.now(), aggiornato: Date.now() } }]);
  await allAgente(ctx, 'Pacco da inoltrare: ' + codice, nome);
  return { id };
}

// ── Agente (solo admin) ─────────────────────────────────────────
async function tutti(_d, ctx) {
  const q = { orderBy: [['creato', 'desc']], limit: 300 };
  const [ordini, pacchi, negozio, ricariche, coupon_, c, prelievi, chat] = await Promise.all([ctx.db.runQuery('agent_orders', q), ctx.db.runQuery('agent_parcels', q), ctx.db.runQuery('agent_shop', { limit: 200 }), ctx.db.runQuery('agent_topups', { where: [['stato', '==', 'attesa']], limit: 100 }), ctx.db.runQuery('agent_coupons', { where: [['pubblico', '==', true]], limit: 100 }), config(ctx.env), ctx.db.runQuery('agent_withdrawals', { where: [['stato', '==', 'attesa']], limit: 100 }), ctx.db.runQuery('agent_chat', { orderBy: [['aggiornato', 'desc']], limit: 40 })]);
  return { ordini, pacchi, negozio, ricariche, coupon: coupon_, config: c, prelievi, chat };
}
async function preventivo(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id);
  stato(d, 'richiesto', 'preventivo');
  if (d.metodo) no('Il cliente ha già scelto il bonifico con il prezzo di prima.', 'failed-precondition');
  if (data.originale !== true) no('Conferma di aver controllato che non è una copia.');
  const extra = {};
  if (d.cerca) {
    // il cliente non ha visto l'articolo: servono una foto e il link dove si compra
    const f = foto(data.foto, 1); extra.trovato = linkSicuro(data.link || d.trovato); extra.nome = testo(data.nome, 120) || d.nome; extra.proposta = true;
    if (!extra.trovato) no('Incolla il link dove si compra: lo vedi solo tu.');
    if (!f.length && !d.proposta) no('Aggiungi una foto dell\'articolo trovato: il cliente decide guardandola.');
    if (sembraCopia(extra.nome, extra.trovato)) no(NOCOPIE);
    if (f.length) await ctx.db.setDoc('agent_photos', 'P' + d.id, { uid: d.uid, foto: f });
  }
  const merce = r2(num(data.merce, 0.01, 50000, 'Scrivi il prezzo della merce.')), commissione = r2(num(data.commissione || 0, 0, 50000, 'Controlla la commissione.')), consegna = r2(num(data.consegna || 0, 0, 5000, 'Controlla la consegna.'));
  const r = await cambia(ctx, 'agent_orders', d, { ...extra, stato: 'preventivo', merce, commissione, consegna, totale: Math.max(1, r2(merce + commissione + consegna - (d.sconto || 0))), notaAgente: testo(data.nota, 300), scade: Date.now() + TRE_GIORNI, domanda: '', risposta: '' });
  await alCliente(ctx, d, d.cerca ? 'Abbiamo trovato quello che cerchi' : 'Il prezzo del tuo articolo è pronto', (extra.nome || d.nome) + ': €' + Math.max(1, r2(merce + commissione + consegna - (d.sconto || 0))).toFixed(2) + '. Hai 72 ore per pagarlo, poi lo compriamo.', 'ordini');
  return r;
}
async function rifiuta(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id);
  stato(d, 'richiesto', 'preventivo');
  if (d.metodo) no('Il cliente ha già scelto il bonifico: aspetta o rimborsalo.', 'failed-precondition');
  const motivo = testo(data.motivo, 300); if (!motivo) no('Scrivi il motivo: il cliente lo legge.');
  await alCliente(ctx, d, 'Non possiamo comprare questo articolo', d.nome + ': ' + motivo, 'ordini');
  return cambia(ctx, 'agent_orders', d, { stato: 'rifiutato', motivo });
}
async function ricevuto(data, ctx) {
  const { l } = await daPagare(data.tipo, [data.id], ctx);
  if (!l[0].metodo) no('Il cliente non ha ancora scelto come pagare.', 'failed-precondition');
  await segnaPagati(data.tipo, l, l[0].metodo === 'bonifico' ? 'bonifico' : 'paypal', ctx);
  await alCliente(ctx, l[0], 'Pagamento ricevuto', data.tipo === 'pacco' ? 'Prepariamo il pacco ' + l[0].id + '.' : 'Ora compriamo «' + l[0].nome + '».', data.tipo === 'pacco' ? 'pacchi' : 'ordini');
  return { ok: true };
}
async function comprato(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id); stato(d, 'pagato');
  return cambia(ctx, 'agent_orders', d, { stato: 'comprato' });
}
async function arrivo(data, ctx) {
  const d = await leggi(ctx, 'agent_orders', data.id); stato(d, 'comprato', 'viaggio');
  const pesoReale = Math.round(num(data.peso, 1, 60000, 'Scrivi il peso in grammi.')), f = foto(data.foto, 4);
  if (!f.length) no('Carica almeno una foto: il cliente la aspetta.');
  const v = await ctx.db.getDoc('agent_photos', d.id);
  await ctx.db.setDoc('agent_photos', d.id, { uid: d.uid, foto: f, richiesta: (v.exists && v.data().richiesta) || [] });
  const r = await cambia(ctx, 'agent_orders', d, { stato: 'magazzino', pesoReale, arrivato: Date.now() });
  await alCliente(ctx, d, 'È arrivato in magazzino', '«' + d.nome + '» è qui: guarda le foto e decidi se spedirlo.', 'magazzino');
  return r;
}
const misure = (m) => (Array.isArray(m) && m.some((x) => Number(x) > 0) ? m.slice(0, 3).map((x) => num(x, 1, 300, 'Controlla le misure del pacco in cm.')) : []);
// pacchi creati prima di avere tariffa e servizi nel documento
const completo = (p) => ({ linea: LINEA_BASE, extra: 0, spedizione: p.totale, ...p });
async function provato(data, ctx) {
  const p = completo(await leggi(ctx, 'agent_parcels', data.id)); stato(p, 'prova');
  const peso = Math.round(num(data.peso, 1, 100000, 'Scrivi il peso in grammi.')), mis = misure(data.misure), spedizione = costoLinea(p.linea, peso, mis), totale = r2(spedizione + p.extra);
  await alCliente(ctx, p, 'Il tuo pacco di prova è pronto', 'Pesa ' + (peso / 1000).toLocaleString('it-IT') + ' kg: spedirlo costa €' + totale.toFixed(2) + '.', 'prova');
  return cambia(ctx, 'agent_parcels', p, { stato: 'dapagare', provato: true, peso, misure: mis, spedizione, totale, scade: Date.now() + TRE_GIORNI });
}
async function pesa(data, ctx) {
  const p = completo(await leggi(ctx, 'agent_parcels', data.id)); stato(p, 'pagato');
  const pesoFinale = Math.round(num(data.peso, 1, 100000, 'Scrivi il peso in grammi.'));
  const mis = misure(data.misure), spedizione = costoLinea(p.linea, pesoFinale, mis), d = r2(spedizione - p.spedizione);
  const campi = { pesoFinale, pesoTassato: pesoTassato(p.linea, pesoFinale, mis), misure: mis, spedizione };
  if (d > 0) {
    await alCliente(ctx, p, 'Il pacco pesa di più del previsto', 'Per farlo partire servono altri €' + d.toFixed(2) + '.', 'pacchi');
    await cambia(ctx, 'agent_parcels', p, { ...campi, stato: 'conguaglio', differenza: d, metodo: '', nc: (p.nc || 0) + 1 });
    return { ok: true, differenza: d };
  }
  // con un coupon la differenza non supera quanto è stato davvero pagato
  const daRendere = Math.min(-d, p.totale) || 0;
  await cambia(ctx, 'agent_parcels', p, { ...campi, stato: 'chiuso', daRendere });
  return { ok: true, daRendere };
}
async function spedisci(data, ctx) {
  const p = await leggi(ctx, 'agent_parcels', data.id); stato(p, 'chiuso');
  const codice = testo(data.codice, 40).replace(/[^A-Za-z0-9 -]/g, ''); if (codice.length < 6) no('Scrivi il codice di spedizione.');
  await alCliente(ctx, p, 'Il tuo pacco è partito', 'Codice DHL: ' + codice, 'pacchi');
  return cambia(ctx, 'agent_parcels', p, { stato: 'spedito', codice });
}
async function rimborsato(data, ctx) {
  const inSaldo = data.dove === 'portafoglio';
  if (data.tipo === 'pacco') {
    const p = await leggi(ctx, 'agent_parcels', data.id); if (!(p.daRendere > 0) || p.reso) no('Niente da rimborsare.', 'failed-precondition');
    if (inSaldo) await muovi(ctx, p.uid, p.daRendere, 'Differenza spedizione ' + p.id, ['rimborso_' + p.id]);
    else await registra(ctx, p, p.daRendere, 'banca o PayPal', 'Differenza resa');
    return cambia(ctx, 'agent_parcels', p, { reso: true });
  }
  const d = await leggi(ctx, 'agent_orders', data.id); stato(d, 'reso', 'pagato');
  if (inSaldo && d.totale > 0) await muovi(ctx, d.uid, d.totale, 'Rimborso ' + d.id, ['rimborso_' + d.id]);
  else await registra(ctx, d, d.totale, 'banca o PayPal', 'Rimborso ' + d.nome);
  try { await ctx.db.increment('users', d.uid, 'lfpoints', -Math.floor(d.totale)); } catch (e) { console.error('agente punti', e && e.message); }
  await alCliente(ctx, d, 'Rimborso inviato', '€' + d.totale.toFixed(2) + ' per «' + d.nome + '»' + (inSaldo ? ', sul tuo portafoglio.' : '.'), inSaldo ? 'portafoglio' : 'ordini');
  return cambia(ctx, 'agent_orders', d, { stato: 'rimborsato' });
}

async function ricaricaArrivata(data, ctx) {
  const t = await leggi(ctx, 'agent_topups', data.id); stato(t, 'attesa');
  await muovi(ctx, t.uid, t.importo, 'Ricarica ' + t.id, ['ricarica_' + t.id]);
  await alCliente(ctx, t, 'Ricarica arrivata', '€' + t.importo.toFixed(2) + ' sono sul tuo portafoglio.', 'portafoglio');
  return cambia(ctx, 'agent_topups', t, { stato: 'accreditata' });
}
async function nuovoCoupon(data, ctx) {
  const codice = String(data.codice || '').trim().toUpperCase(); if (!/^[A-Z0-9]{4,20}$/.test(codice)) no('Il codice va da 4 a 20 lettere o numeri, senza spazi.');
  const percentuale = data.percentuale === true, valore = r2(num(data.valore, 0.5, percentuale ? 90 : 500, percentuale ? 'La percentuale va da 1 a 90.' : 'Controlla il valore.'));
  const giorni = num(data.giorni || 0, 0, 3650, 'Controlla i giorni di validità.');
  try { await ctx.db.createAtomic([{ collection: 'agent_coupons', id: codice, mustNotExist: true, fields: { pubblico: true, valore, percentuale, su: data.su === 'pacco' ? 'pacco' : 'tutto', minimo: r2(num(data.minimo || 0, 0, 5000, 'Controlla la spesa minima.')), scade: giorni ? Date.now() + giorni * 864e5 : 0, creato: Date.now() } }]); }
  catch (e) { if (e.code === 'already-exists') no('Questo codice esiste già.', 'failed-precondition'); throw e; }
  return { codice };
}
async function togliCoupon(data, ctx) { const c = await leggi(ctx, 'agent_coupons', data.id); if (c.pubblico !== true) no('Non trovato.', 'not-found'); await ctx.db.deleteDoc('agent_coupons', c.id); return { ok: true }; }

// ── Negozio ─────────────────────────────────────────────────────
// La lista pubblica sta nel KV: i visitatori non consumano letture Firestore.
async function pubblica(ctx) {
  const l = (await ctx.db.runQuery('agent_shop', { limit: 200 })).sort((a, b) => (b.creato || 0) - (a.creato || 0)).map(({ link, fattura, ...p }) => p);
  if (ctx.env.CATALOG) await ctx.env.CATALOG.put(KV_NEGOZIO, JSON.stringify(l));
}
function campiArticolo(data) {
  const lista = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => testo(x, 30)).filter(Boolean))].slice(0, 20);
  const nome = testo(data.nome, 90), link = linkSicuro(data.link), taglie = lista(data.taglie);
  if (!nome) no('Scrivi il nome.');
  if (sembraCopia(nome, link)) no(NOCOPIE);
  if (data.originale !== true) no('Conferma che non è una copia.');
  return { nome, link, categoria: testo(data.categoria, 30) || 'Altro', prezzo: r2(num(data.prezzo, 0.5, 10000, 'Scrivi il prezzo di vendita.')), peso: Math.round(num(data.peso, 1, 60000, 'Scrivi il peso in grammi.')),
    taglie: taglie.length ? taglie : ['Unica'], colori: lista(data.colori), foto: '' };
}
async function articolo(data, ctx) {
  const id = nuovoId('NG');
  await ctx.db.setDoc('agent_shop', id, { ...campiArticolo(data), foto: foto(data.foto, 1)[0] || '', creato: Date.now() });
  await pubblica(ctx);
  return { id };
}
// Caricamento da CSV, fino a 50 righe per volta. Il codice nasce dalla riga: lo
// stesso file caricato due volte non crea doppioni. Le righe sbagliate non fermano
// le altre: tornano indietro con il motivo.
const MAX_NEGOZIO = 200;
async function articoli(data, ctx) {
  const l = Array.isArray(data.articoli) ? data.articoli : [];
  if (!l.length || l.length > 50) no('Manda da 1 a 50 articoli per volta.');
  const scartati = [], righe = new Map(), ora = Date.now(); let doppi = 0;
  for (const [i, r] of l.entries()) {
    const a = r && typeof r === 'object' ? r : {};
    try {
      const c = campiArticolo(a), marca = testo(a.marca, 40), fattura = testo(a.fattura, 80), img = linkSicuro(a.foto);
      if (img && !img.startsWith('https:')) no('Il link della foto deve iniziare con https://');
      // Yupoo: gli album dei fornitori di copie del sito di prima
      if (sembraCopia(marca, img) || /yupoo|yunjifen/i.test(c.link + img)) no(NOCOPIE);
      if ((marca || MARCHE.test(c.nome)) && !fattura) no('Articolo di marca: scrivi il numero della fattura del fornitore autorizzato.');
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(testo(a.codice, 80) || c.link || (marca + '|' + c.nome).toLowerCase())));
      const id = 'NG' + Array.from(h.slice(0, 10), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
      if (righe.has(id)) { doppi++; continue; }
      righe.set(id, { ...c, foto: img, marca, fattura, creato: ora - i });
    } catch (e) {
      if (!(e instanceof HttpsError)) throw e;
      scartati.push({ riga: Math.trunc(Number(a.riga)) || i + 1, nome: testo(a.nome, 60), motivo: e.message });
    }
  }
  const ids = [...righe.keys()], gia = ids.length ? await ctx.db.getMany('agent_shop', ids) : [], nuovi = ids.filter((_, i) => !gia[i].exists);
  if (nuovi.length) {
    const n = (await ctx.db.runQuery('agent_shop', { limit: MAX_NEGOZIO })).length;
    if (n + nuovi.length > MAX_NEGOZIO) no('Il Negozio tiene al massimo ' + MAX_NEGOZIO + ' articoli: ora sono ' + n + ' e ne stai aggiungendo ' + nuovi.length + '.');
    await ctx.db.createAtomic(nuovi.map((id) => ({ collection: 'agent_shop', id, fields: righe.get(id), mustNotExist: true })));
    await pubblica(ctx);
  }
  return { aggiunti: nuovi.length, presenti: ids.length - nuovi.length + doppi, scartati };
}
// Elenco articoli del negozio di un fornitore: torna al pannello, non salva niente.
async function leggiNegozio(data, ctx) {
  await limita(ctx.db, 'agente_leggi_' + ctx.auth.uid, 60, 3600, 'Hai letto troppi negozi: riprova tra un\'ora.');
  const x = new URL(linkSicuro(/^https?:/.test(String(data.link)) ? data.link : 'https://' + testo(data.link, 300)) || no('Incolla il link del negozio.')), h = x.hostname;
  if (x.protocol !== 'https:' || x.port || !/\.[a-z]{2,}$/i.test(h) || /\.(local|internal|localhost)$/i.test(h)) no('Il link del negozio non è valido.');
  if (sembraCopia(h.replace(/[.-]/g, ' ')) || /yupoo|yunjifen/i.test(h)) no(NOCOPIE);
  if (/(taobao|tmall|1688|weidian|aliexpress|temu|shein)\./i.test(h)) no('Questo mercato non lascia leggere gli articoli in automatico. Chiedi al venditore il listino in Excel o CSV e caricalo qui sotto.');
  const r = await leggiSito(x, Math.trunc(num(data.pagina || 1, 1, 100, 'Pagina non valida.')));
  if (!r) no('Questo negozio non si legge in automatico: funziona con i negozi Shopify e WooCommerce. Chiedi al fornitore il listino in Excel o CSV e caricalo qui sotto.', 'failed-precondition');
  const articoli = [];
  for (const a of r.articoli) {
    const nome = testo(a.nome, 90), venditore = testo(a.venditore, 40);
    if (!nome || !(a.prezzo > 0) || sembraCopia(nome, venditore)) continue;
    articoli.push({ codice: h + '#' + a.id, nome, marca: MARCHE.test(venditore) ? venditore : '', diMarca: MARCHE.test(venditore + ' ' + nome), venditore, tipo: testo(a.tipo, 80), prezzo: r2(a.prezzo), peso: Math.round(a.peso) || 0, taglie: a.taglie, colori: a.colori, foto: /^https:/.test(a.foto || '') ? a.foto : '', link: a.link || '' });
  }
  return { valuta: testo(r.valuta, 3), altro: r.altro, articoli };
}
async function togliArticolo(data, ctx) { await leggi(ctx, 'agent_shop', data.id); await ctx.db.deleteDoc('agent_shop', data.id); await pubblica(ctx); return { ok: true }; }
export const configPubblica = async (env) => { const { linee, servizi, deposito, prova, affiliati, unboxing, ricariche } = await config(env); return { linee, servizi, deposito, prova, affiliati, unboxing, ricariche }; };
export async function negozio(env) {
  const v = env.CATALOG ? await env.CATALOG.get(KV_NEGOZIO, 'json').catch(() => null) : null;
  return Array.isArray(v) ? v : [];
}

// attrezzi per agente-extra.js
export const base = { r2, no, testo, num, nuovoId, linkSicuro, leggi, stato, cambia, alCliente, allAgente, muovi };
const CLIENTE = { portafoglio, ricarica, annullaRicarica, pagaSaldo, coupon, usaCoupon, convertiPunti, salvaProfilo, inoltro, crea, miei, foto: fotoDi, annulla, reso, pacco, annullaPacco, consegnato, bonifico, paga, incassa, ...CLIENTE_EXTRA };
const AGENTE = { provato, ricaricaArrivata, nuovoCoupon, togliCoupon, tutti, preventivo, rifiuta, ricevuto, comprato, arrivo, pesa, spedisci, rimborsato, articolo, articoli, leggiNegozio, togliArticolo, ...AGENTE_EXTRA };
export async function agente(data, ctx) {
  const d = data && typeof data === 'object' ? data : {}, a = String(d.azione || '');
  if (Object.hasOwn(CLIENTE, a)) return CLIENTE[a](d, ctx);
  if (Object.hasOwn(AGENTE, a)) { if (!isAdminToken(ctx.auth.token, ctx.env)) no('Solo per l\'agente.', 'permission-denied'); return AGENTE[a](d, ctx); }
  return no('Azione sconosciuta.');
}
