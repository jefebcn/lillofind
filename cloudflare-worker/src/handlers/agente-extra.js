// Agente d'acquisto, seconda parte: conguagli, domande, assistenza, prelievi,
// transazioni, livelli, affiliati, unboxing e impostazioni. Entra solo da
// agente.js, che controlla accesso e permessi.
import { base as B } from './agente.js';
import { config, KV_CONFIG } from '../lib/agente-config.js';
import { claimReferrals } from './loyalty.js';
import { limita } from '../lib/limiti.js';

const giorno = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');
export const TRE_GIORNI = 72 * 36e5;

// ── Conguaglio e domande sull'ordine ────────────────────────────
async function conguaglio(data, ctx) {
  const d = await B.leggi(ctx, 'agent_orders', data.id); B.stato(d, 'pagato');
  const differenza = B.r2(B.num(data.importo, 0.5, 5000, 'Scrivi quanto manca.')), motivo = B.testo(data.motivo, 300);
  if (!motivo) B.no('Scrivi il motivo: il cliente lo legge.');
  await B.alCliente(ctx, d, 'Il prezzo è cambiato', d.nome + ': servono altri €' + differenza.toFixed(2) + '. ' + motivo + ' Puoi pagare la differenza oppure annullare e riavere i soldi.', 'ordini');
  return B.cambia(ctx, 'agent_orders', d, { stato: 'conguaglio', differenza, motivo, metodo: '', nc: (d.nc || 0) + 1 });
}
async function rifiutaConguaglio(data, ctx) {
  const d = await B.leggi(ctx, 'agent_orders', data.id, true); B.stato(d, 'conguaglio');
  if (d.metodo) B.no('Hai già scelto come pagare: scrivici per annullare.', 'failed-precondition');
  await B.allAgente(ctx, 'Differenza rifiutata: ' + d.id, d.nome + ': da rimborsare €' + d.totale.toFixed(2));
  return B.cambia(ctx, 'agent_orders', d, { stato: 'reso', motivo: 'Non vuole pagare la differenza' });
}
async function rinnova(data, ctx) {
  const pacco = data.tipo === 'pacco', col = pacco ? 'agent_parcels' : 'agent_orders', d = await B.leggi(ctx, col, data.id, true);
  B.stato(d, pacco ? 'dapagare' : 'preventivo');
  if (d.metodo || !d.scade || d.scade > Date.now()) B.no('Il prezzo è ancora valido.', 'failed-precondition');
  // un articolo da link va ricontrollato; pacco e Negozio hanno prezzi nostri
  if (!pacco && !d.negozioId) { await B.allAgente(ctx, 'Prezzo da rifare: ' + d.id, d.nome); return B.cambia(ctx, col, d, { stato: 'richiesto', scade: 0 }); }
  if (!pacco) {
    const s = await ctx.db.getDoc('agent_shop', d.negozioId); if (!s.exists) B.no('Questo articolo non è più nel Negozio.', 'failed-precondition');
    const merce = B.r2(s.data().prezzo * d.quantita); return B.cambia(ctx, col, d, { merce, totale: Math.max(1, B.r2(merce - (d.sconto || 0))), scade: Date.now() + TRE_GIORNI });
  }
  return B.cambia(ctx, col, d, { scade: Date.now() + TRE_GIORNI });
}
async function domanda(data, ctx) {
  const d = await B.leggi(ctx, 'agent_orders', data.id); B.stato(d, 'richiesto', 'preventivo', 'pagato');
  const t = B.testo(data.testo, 400); if (!t) B.no('Scrivi la domanda.');
  await B.alCliente(ctx, d, 'Abbiamo una domanda sul tuo ordine', d.nome + ': ' + t, 'ordini');
  return B.cambia(ctx, 'agent_orders', d, { domanda: t, risposta: '' });
}
async function risposta(data, ctx) {
  const d = await B.leggi(ctx, 'agent_orders', data.id, true); if (!d.domanda || d.risposta) B.no('Non c\'è una domanda aperta.', 'failed-precondition');
  const t = B.testo(data.testo, 400); if (!t) B.no('Scrivi la risposta.');
  await B.allAgente(ctx, 'Risposta su ' + d.id, d.nome + ': ' + t);
  return B.cambia(ctx, 'agent_orders', d, { risposta: t });
}
async function venditoreSpedito(data, ctx) { const d = await B.leggi(ctx, 'agent_orders', data.id); B.stato(d, 'comprato'); return B.cambia(ctx, 'agent_orders', d, { stato: 'viaggio' }); }

// ── Assistenza: una conversazione per cliente ───────────────────
async function aggiungi(ctx, uid, m, campi) {
  const s = await ctx.db.getDoc('agent_chat', uid), d = s.exists ? s.data() : { messaggi: [] };
  await ctx.db.setDoc('agent_chat', uid, { ...d, ...campi, messaggi: [...d.messaggi, { ...m, creato: Date.now() }].slice(-100), aggiornato: Date.now() });
}
async function chat(_d, ctx) {
  const s = await ctx.db.getDoc('agent_chat', ctx.auth.uid), d = s.exists ? s.data() : { messaggi: [] };
  if (d.perCliente) await ctx.db.updateDoc('agent_chat', ctx.auth.uid, { perCliente: false });
  return { messaggi: d.messaggi };
}
async function scrivi(data, ctx) {
  const t = B.testo(data.testo, 1000); if (!t) B.no('Scrivi un messaggio.');
  await limita(ctx.db, 'agente_chat_' + ctx.auth.uid, 30, 3600, 'Hai scritto tanti messaggi: aspetta la nostra risposta.');
  await aggiungi(ctx, ctx.auth.uid, { da: 'cliente', testo: t }, { email: String(ctx.auth.email || ''), perAgente: true });
  await B.allAgente(ctx, 'Messaggio da ' + (ctx.auth.email || 'un cliente'), t);
  return { ok: true };
}
async function rispondi(data, ctx) {
  const uid = String(data.uid || ''), t = B.testo(data.testo, 1000); if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || !t) B.no('Scrivi un messaggio.');
  const s = await ctx.db.getDoc('agent_chat', uid); if (!s.exists) B.no('Non trovato.', 'not-found');
  await aggiungi(ctx, uid, { da: 'agente', testo: t }, { perAgente: false, perCliente: true });
  await B.alCliente(ctx, s.data(), 'Ti abbiamo risposto', t, 'assistenza');
  return { ok: true };
}

// ── Transazioni e prelievi ──────────────────────────────────────
async function transazioni(_d, ctx) {
  const w = { where: [['uid', '==', ctx.auth.uid]], limit: 200 };
  const [p, r] = await Promise.all([ctx.db.runQuery('agent_pays', w), ctx.db.runQuery('agent_withdrawals', w)]), via = ({ uid, ...x }) => x;
  return { transazioni: p.map(via).sort((a, b) => b.creato - a.creato), prelievi: r.map(via).sort((a, b) => b.creato - a.creato) };
}
export function ibanValido(v) {
  const s = String(v || '').replace(/\s/g, '').toUpperCase(); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return '';
  let r = 0; for (const c of s.slice(4) + s.slice(0, 4)) r = Number(String(r) + (/\d/.test(c) ? c : c.charCodeAt(0) - 55)) % 97;
  return r === 1 ? s : '';
}
async function preleva(data, ctx) {
  const importo = B.r2(B.num(data.importo, 5, 5000, 'Puoi prelevare da 5 € in su.')), iban = ibanValido(data.iban), intestatario = B.testo(data.intestatario, 90);
  if (!iban) B.no('Controlla l\'IBAN.'); if (!intestatario) B.no('Scrivi l\'intestatario del conto.');
  await limita(ctx.db, 'agente_prel_' + ctx.auth.uid, 3, 86400, 'Hai già chiesto 3 prelievi oggi.');
  const id = B.nuovoId('PR');
  // la richiesta e i soldi scalati entrano nello stesso commit
  await B.muovi(ctx, ctx.auth.uid, -importo, 'Prelievo ' + id, [], [{ collection: 'agent_withdrawals', id, mustNotExist: true, fields: { uid: ctx.auth.uid, email: String(ctx.auth.email || ''), importo, iban, intestatario, stato: 'attesa', creato: Date.now() } }]);
  await B.allAgente(ctx, 'Prelievo richiesto: €' + importo.toFixed(2), ctx.auth.email || '');
  return { id };
}
async function prelievo(data, ctx) {
  const p = await B.leggi(ctx, 'agent_withdrawals', data.id); B.stato(p, 'attesa');
  if (data.esito === 'fatto') { await B.alCliente(ctx, p, 'Prelievo inviato', '€' + p.importo.toFixed(2) + ' sono in viaggio verso il tuo conto.', 'portafoglio'); return B.cambia(ctx, 'agent_withdrawals', p, { stato: 'fatto' }); }
  const nota = B.testo(data.motivo, 300); if (!nota) B.no('Scrivi il motivo: il cliente lo legge.');
  await B.muovi(ctx, p.uid, p.importo, 'Prelievo non riuscito ' + p.id, ['prelievo_' + p.id]);
  await B.alCliente(ctx, p, 'Prelievo non riuscito', nota + ' I soldi sono di nuovo nel portafoglio.', 'portafoglio');
  return B.cambia(ctx, 'agent_withdrawals', p, { stato: 'rifiutato', nota });
}

// ── Punti del giorno, inviti, unboxing ──────────────────────────
async function presenza(_d, ctx) {
  const g = giorno();
  try { await ctx.db.createAtomic([{ collection: 'agent_locks', id: 'giorno_' + ctx.auth.uid + '_' + g, fields: { g }, mustNotExist: true }]); }
  catch (e) { if (e.code === 'already-exists') B.no('Oggi l\'hai già preso: torna domani.', 'failed-precondition'); throw e; }
  await ctx.db.increment('users', ctx.auth.uid, 'lfpoints', 1);
  await ctx.db.setDoc('agent_giorni', ctx.auth.uid, { ultimo: g });
  return { punti: 1 };
}
async function affiliati(_d, ctx) {
  try { await claimReferrals({}, ctx); } catch (e) { console.error('agente inviti', e && e.message); }
  const [l, m, c] = await Promise.all([ctx.db.runQuery('referrals', { where: [['referrer', '==', ctx.auth.uid]], limit: 200 }), ctx.db.runQuery('agent_moves', { where: [['uid', '==', ctx.auth.uid]], limit: 300 }), config(ctx.env)]);
  return { iscritti: new Set(l.map((x) => x.referred)).size, attivi: new Set(l.filter((x) => x.credited === true && !x.rejected).map((x) => x.referred)).size, guadagno: B.r2(m.filter((x) => x.invito).reduce((s, x) => s + x.importo, 0)), percentuale: c.affiliati };
}
// Alla consegna del pacco: percentuale della spedizione a chi ha invitato.
export async function commissioneInvito(ctx, p) {
  const c = await config(ctx.env); if (!(c.affiliati > 0)) return;
  const [r] = await ctx.db.runQuery('referrals', { where: [['referred', '==', p.uid]], limit: 1 });
  if (!r || !r.referrer || r.referrer === p.uid) return;
  const v = B.r2((p.spedizione || 0) * c.affiliati / 100); if (v < 0.01) return;
  await B.muovi(ctx, r.referrer, v, 'Commissione per un amico invitato', ['invito_' + p.id], [], { invito: true });
}
async function unboxing(data, ctx) {
  const c = await config(ctx.env); if (!(c.unboxing > 0)) B.no('In questo momento non ci sono premi per gli unboxing.', 'failed-precondition');
  const p = await B.leggi(ctx, 'agent_parcels', data.id, true); B.stato(p, 'consegnato');
  if (p.unboxing && p.unboxing.stato !== 'rifiutato') B.no('Per questo pacco hai già mandato il link.', 'failed-precondition');
  const link = B.linkSicuro(data.link); if (!link) B.no('Incolla il link del tuo post o video.');
  await B.allAgente(ctx, 'Unboxing da controllare: ' + p.id, link);
  return B.cambia(ctx, 'agent_parcels', p, { unboxing: { link, stato: 'attesa' } });
}
async function valutaUnboxing(data, ctx) {
  const p = await B.leggi(ctx, 'agent_parcels', data.id); if (!p.unboxing || p.unboxing.stato !== 'attesa') B.no('Niente da valutare.', 'failed-precondition');
  if (data.esito !== 'ok') { await B.alCliente(ctx, p, 'Unboxing non accettato', B.testo(data.motivo, 200) || 'Controlla che il post sia pubblico.', 'unboxing'); return B.cambia(ctx, 'agent_parcels', p, { unboxing: { ...p.unboxing, stato: 'rifiutato' } }); }
  const { unboxing: premio } = await config(ctx.env);
  await B.muovi(ctx, p.uid, premio, 'Premio unboxing ' + p.id, ['unboxing_' + p.id]);
  await B.alCliente(ctx, p, 'Premio unboxing', '€' + premio.toFixed(2) + ' sul tuo portafoglio. Grazie!', 'portafoglio');
  return B.cambia(ctx, 'agent_parcels', p, { unboxing: { ...p.unboxing, stato: 'premiato' } });
}

// ── Impostazioni ────────────────────────────────────────────────
async function impostazioni(data, ctx) {
  const c = await config(ctx.env), n = (v, min, max, m) => B.r2(B.num(v || 0, min, max, m));
  if ('magazzino' in data) c.magazzino = String(data.magazzino == null ? '' : data.magazzino).replace(/[<>]/g, '').trim().slice(0, 600);
  if ('deposito' in data) c.deposito = Math.trunc(n(data.deposito, 0, 365, 'Controlla i giorni di deposito.'));
  if ('prova' in data) c.prova = n(data.prova, 0, 100, 'Controlla il prezzo della prova pacco.');
  if ('affiliati' in data) c.affiliati = n(data.affiliati, 0, 30, 'La percentuale affiliati va da 0 a 30.');
  if ('unboxing' in data) c.unboxing = n(data.unboxing, 0, 100, 'Controlla il premio unboxing.');
  if ('ricariche' in data) c.ricariche = data.ricariche === true;
  if (Array.isArray(data.servizi)) c.servizi = data.servizi.slice(0, 12).map((x) => ({ id: /^SV[A-Z0-9]+$/.test(x.id) ? x.id : B.nuovoId('SV'), nome: B.testo(x.nome, 80), prezzo: n(x.prezzo, 0, 500, 'Controlla i prezzi dei servizi.') })).filter((x) => x.nome);
  if (Array.isArray(data.linee)) {
    c.linee = data.linee.slice(0, 15).map((x) => {
      const paesi = [...new Set((Array.isArray(x.paesi) ? x.paesi : []).map((p) => String(p).trim().toUpperCase()).filter((p) => /^[A-Z]{2}$/.test(p)))];
      const l = { paesi, base: n(x.base, 0.5, 1000, 'Controlla il prezzo base della tariffa.'), kg: n(x.kg, 0.1, 100, 'Controlla i kg inclusi.'), passo: n(x.passo, 0.05, 50, 'Controlla lo scatto di peso.'), eur: n(x.eur, 0, 1000, 'Controlla il prezzo per scatto.'), divisore: Math.trunc(n(x.divisore || 6000, 1000, 10000, 'Il divisore va da 1000 a 10000.')), tempi: B.testo(x.tempi, 60) };
      if (!paesi.length) B.no('Ogni tariffa ha bisogno di almeno un Paese (due lettere, per esempio IT).');
      return l;
    });
    if (!c.linee.length) B.no('Serve almeno una tariffa di spedizione.');
  }
  await ctx.env.CATALOG.put(KV_CONFIG, JSON.stringify(c));
  return { ok: true };
}

export const CLIENTE_EXTRA = { rifiutaConguaglio, rinnova, risposta, chat, scrivi, transazioni, preleva, presenza, affiliati, unboxing };
export const AGENTE_EXTRA = { conguaglio, domanda, venditoreSpedito, rispondi, prelievo, valutaUnboxing, impostazioni };
