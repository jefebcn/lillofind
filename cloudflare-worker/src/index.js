// ════════════════════════════════════════════════════════════════
// LilloFind — Backend su Cloudflare Workers
// Sostituisce le Firebase Cloud Functions mantenendo lo stesso
// "contratto" col frontend (protocollo callable: body {data}, resp {result}).
// Deploy automatico via GitHub Actions (cloudflare-worker-deploy.yml).
// ════════════════════════════════════════════════════════════════

import { Hono } from 'hono';
import { Firestore } from './lib/firestore.js';
import { verifyIdToken, bearerFrom, isAdminToken } from './lib/auth.js';
import { HttpsError } from './lib/errors.js';
import * as admin from './handlers/admin.js';
import * as checkout from './handlers/checkout.js';
import * as scrapers from './handlers/scrapers.js';
import * as stream from './handlers/stream.js';
import * as loyalty from './handlers/loyalty.js';
import * as catalog from './handlers/catalog.js';
import * as telemetry from './handlers/telemetry.js';
import * as tracking from './handlers/tracking.js';
import * as reminders from './handlers/reminders.js';
import * as daily from './handlers/daily.js';
import * as visual from './handlers/visual.js';
import * as agente from './handlers/agente.js';
import { isAllowedSource, rewriteManifest } from './lib/stream-lib.js';

const app = new Hono();

// ── CORS ────────────────────────────────────────────────────────
// In produzione ALLOWED_ORIGINS elenca SOLO i domini del sito (niente
// localhost: per lo sviluppo si mette in cloudflare-worker/.dev.vars).
// Senza header Origin (curl, server, app) non si manda nessun
// Access-Control-Allow-Origin: il CORS serve solo ai browser, e prima in
// quel caso si rispondeva '*'. Lista vuota = nessuna origine ammessa.
function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = !!origin && (allowed.includes('*') || allowed.includes(origin));
  if (!ok) {
    // Origine assente o non autorizzata: nessun Access-Control-Allow-Origin
    // → il browser blocca la lettura della risposta.
    return { 'Vary': 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

app.use('*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (c.req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin, c.env) });
  }
  await next();
  // Le risposte immutabili (es. dalla cache di proxyImage) non permettono di
  // modificare gli header → il set lancerebbe eccezione (500). Le proteggiamo:
  // hanno già i propri header CORS.
  try {
    const h = corsHeaders(origin, c.env);
    for (const k of Object.keys(h)) c.res.headers.set(k, h[k]);
  } catch (_) { /* header immutabili — ignora */ }
});

const HTTP_STATUS = {
  'ok': 200, 'invalid-argument': 400, 'unauthenticated': 401,
  'permission-denied': 403, 'not-found': 404, 'already-exists': 409,
  'failed-precondition': 400, 'resource-exhausted': 429, 'internal': 500, 'unavailable': 503,
};

// Wrapper che replica il protocollo Firebase callable.
//   opts.auth: 'required' | 'admin' | 'none'
function callable(handler, opts = {}) {
  return async (c) => {
    const env = c.env;
    try {
      let body = {};
      try { body = await c.req.json(); } catch (_) { body = {}; }
      const data = body && typeof body === 'object' && 'data' in body ? body.data : body;

      const ctx = { env, db: new Firestore(env), auth: null,
        ip: c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || '',
        waitUntil: (p) => { try { c.executionCtx.waitUntil(p); } catch (_) { return p; } } };

      if (opts.auth === 'required' || opts.auth === 'admin' || opts.auth === 'adminEmail') {
        const token = bearerFrom(c.req.raw);
        if (!token) throw new HttpsError('unauthenticated', 'Login richiesto.');
        let decoded;
        try { decoded = await verifyIdToken(token, env.FIREBASE_PROJECT_ID); }
        catch (e) { throw new HttpsError('unauthenticated', 'Token non valido.'); }
        ctx.auth = { uid: decoded.uid, email: decoded.email, token: decoded };

        // 'admin' e 'adminEmail' ora sono la stessa cosa: decide il token
        // (claim admin:true, o email dell'allowlist VERIFICATA). Il campo
        // users.isAdmin non conta piu' niente. Vedi isAdminToken in lib/auth.js.
        if ((opts.auth === 'admin' || opts.auth === 'adminEmail') && !isAdminToken(decoded, env)) {
          throw new HttpsError('permission-denied', 'Solo admin.');
        }

        // Rifiuta gli account anonimi dove serve un utente vero (es. /streamPlay).
        if (opts.noAnonymous && decoded.firebase && decoded.firebase.sign_in_provider === 'anonymous') {
          throw new HttpsError('unauthenticated', 'Accedi con un account per continuare.');
        }
      }

      const result = await handler(data, ctx);
      return c.json({ result: result ?? null });
    } catch (e) {
      const code = e instanceof HttpsError ? e.code : 'internal';
      const status = HTTP_STATUS[code] || 500;
      if (code === 'internal') console.error('Worker error:', e && e.stack ? e.stack : e);
      return c.json({ error: { status: code, message: e.message || 'Errore interno' } }, status);
    }
  };
}

// ════════════════════════════════════════════════════════════════
// proxyImage — proxy immagini Yupoo (GET pubblico, cacheable)
// ════════════════════════════════════════════════════════════════
app.get('/proxyImage', async (c) => {
  const url = c.req.query('url');
  if (!url) return c.text('Missing url', 400);
  let parsed;
  try { parsed = new URL(url); } catch (e) { return c.text('Invalid URL', 400); }
  const ok = parsed.hostname.endsWith('.yupoo.com') || parsed.hostname.endsWith('.yunjifen.com')
    || parsed.hostname === 'yupoo.com' || parsed.hostname === 'yunjifen.com';
  if (!ok) return c.text('Host not allowed', 403);

  // Foto Yupoo eliminata: Yupoo NON dà errore ma serve un placeholder
  // ("图片暂时无法展示", PNG 470x380 da 17.670 byte, header x-errno). Lo
  // trasformiamo in 410 Gone così il sito può nascondere il prodotto.
  // ?check=1 → risposta senza corpo (204 ok / 410 rotta) per le scansioni admin.
  const checkOnly = c.req.query('check') === '1';
  const PLACEHOLDER_BYTES = 17670;
  const goneResp = () => new Response(checkOnly ? null : 'Yupoo image removed', {
    status: 410,
    headers: { 'X-LF-Broken': '1', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-LF-Broken' },
  });
  const okCheck = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });

  // Cache v2 — la chiave dipende solo da ?url= (i parametri v/check servono
  // al browser e alle scansioni, non devono moltiplicare la cache edge).
  const cache = caches.default;
  const cacheUrl = new URL(c.req.url);
  cacheUrl.searchParams.delete('v');
  cacheUrl.searchParams.delete('check');
  cacheUrl.searchParams.set('_cv', '2');
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit && hit.ok) {
    // Le vecchie voci in cache possono contenere il placeholder: riconoscilo.
    const hct = (hit.headers.get('content-type') || '');
    if (hct.includes('png')) {
      const hb = await hit.arrayBuffer();
      if (hb.byteLength === PLACEHOLDER_BYTES) return goneResp();
      if (checkOnly) return okCheck();
      return new Response(hb, hit);
    }
    if (checkOnly) return okCheck();
    return new Response(hit.body, hit); // copia mutabile
  }

  const reqHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Referer': `https://${parsed.hostname}/`,
    'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
    'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    // Retry con backoff: Yupoo restituisce 5xx/429 in caso di throttling temporaneo
    let upstream = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        upstream = await fetch(url, { headers: reqHeaders, signal: AbortSignal.timeout(12000) });
      } catch (fe) {
        if (attempt < 2) { await sleep(350 * (attempt + 1)); continue; }
        throw fe;
      }
      if (upstream.ok) break;
      // 5xx o 429 → riprova; 4xx (es. 404) → esci subito
      if ((upstream.status >= 500 || upstream.status === 429) && attempt < 2) {
        await sleep(350 * (attempt + 1));
        continue;
      }
      break;
    }
    if (!upstream || !upstream.ok) {
      return new Response('Upstream error', {
        status: (upstream && upstream.status) || 502,
        headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
      });
    }
    const ct = (upstream.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const buf = await upstream.arrayBuffer();
    if (upstream.headers.get('x-errno') || (ct === 'image/png' && buf.byteLength === PLACEHOLDER_BYTES)) {
      return goneResp();
    }
    if (checkOnly) {
      c.executionCtx.waitUntil(cache.put(cacheKey, new Response(buf, { headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable', 'Access-Control-Allow-Origin': '*' } })));
      return okCheck();
    }
    const resp = new Response(buf, {
      headers: {
        'Content-Type': ct,
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      },
    });
    c.executionCtx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (e) {
    return new Response('Fetch error', {
      status: 502,
      headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
    });
  }
});

// ── Catalogo shop (da Cloudflare KV, 0 letture Firestore) ───────
app.get('/catalog', (c) => catalog.getCatalog(c));

// ── Errori JavaScript del sito → log del Worker ──────────────────
app.post('/clientError', (c) => telemetry.clientError(c));

// ── Health check ────────────────────────────────────────────────
app.get('/', (c) => c.json({ ok: true, service: 'lillofind-worker' }));

// ── Geo del visitatore (da Cloudflare, no servizi esterni) ──────
// Usato dal tracker di presenza per sapere indicativamente da dove
// arrivano i visitatori (livello paese/città, nessuna posizione precisa).
app.get('/geo', (c) => {
  const cf = (c.req.raw && c.req.raw.cf) || {};
  return c.json({
    country: cf.country || '',
    city: cf.city || '',
    region: cf.region || '',
  });
});

// ── Diagnostica (pubblica, nessun dato sensibile) ───────────────
// Verifica che i secret e l'accesso a Firestore siano configurati bene.
// Utile subito dopo il deploy: GET /diag
app.get('/diag', async (c) => {
  const env = c.env;
  // Solo admin: rivela quali secret sono configurati ed eventuali errori Firestore.
  try {
    const decoded = await verifyIdToken(bearerFrom(c.req.raw), env.FIREBASE_PROJECT_ID);
    if (!isAdminToken(decoded, env)) return c.json({ error: 'Solo admin' }, 403);
  } catch (_) { return c.json({ error: 'Login admin richiesto' }, 401); }
  const out = {
    projectId: env.FIREBASE_PROJECT_ID || null,
    secrets: {
      FIREBASE_SERVICE_ACCOUNT: !!env.FIREBASE_SERVICE_ACCOUNT,
      STRIPE_SECRET_KEY: !!env.STRIPE_SECRET_KEY,
      RESEND_API_KEY: !!env.RESEND_API_KEY,
      ANTHROPIC_API_KEY: !!env.ANTHROPIC_API_KEY,
      TRACK17_TOKEN: !!env.TRACK17_TOKEN,
      TMDB_API_KEY: !!env.TMDB_API_KEY,
    },
    firestore: { reachable: false },
  };
  try {
    out.firestore = await new Firestore(env).ping();
  } catch (e) {
    out.firestore = { reachable: false, error: e.message };
  }
  return c.json(out);
});

// ════════════════════════════════════════════════════════════════
// TMDB — "Cosa guardare" (GET pubblico, cacheable)
// Proxy verso The Movie Database. La chiave resta lato server (secret
// TMDB_API_KEY) e non viene mai esposta al browser. Solo percorsi in
// whitelist: nessun open-proxy. Dati/immagini 100% ufficiali e legali.
// ════════════════════════════════════════════════════════════════
const TMDB_BASE = 'https://api.themoviedb.org/3';
// Costruisce SOLO percorsi TMDB consentiti a partire da parametri semplici.
function tmdbPath(kind, q) {
  const L = 'language=it-IT';
  switch (kind) {
    case 'trending': return `/trending/all/week?${L}`;
    case 'movies':   return `/movie/popular?${L}&region=IT`;
    case 'tv':       return `/tv/popular?${L}`;
    case 'search': {
      const query = (q.q || '').slice(0, 120);
      if (!query.trim()) return null;
      return `/search/multi?${L}&include_adult=false&query=${encodeURIComponent(query)}`;
    }
    case 'detail': {
      const type = q.type === 'tv' ? 'tv' : 'movie';
      const id = String(q.id || '').replace(/[^0-9]/g, '').slice(0, 12);
      if (!id) return null;
      return `/${type}/${id}?${L}&append_to_response=videos,watch/providers,credits`;
    }
    default: return null;
  }
}
app.get('/tmdb', async (c) => {
  const env = c.env;
  const kind = c.req.query('kind') || 'trending';
  const path = tmdbPath(kind, { q: c.req.query('q'), type: c.req.query('type'), id: c.req.query('id') });
  if (!path) return c.json({ error: 'invalid-request', results: [] }, 400);
  // Senza chiave configurata: rispondi in modo "morbido" così il frontend
  // mostra lo stato "presto disponibile" invece di un errore.
  if (!env.TMDB_API_KEY) {
    return c.json({ error: 'tmdb-not-configured', results: [] },
      200, { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  }
  const upstream = `${TMDB_BASE}${path}${path.includes('?') ? '&' : '?'}api_key=${env.TMDB_API_KEY}`;

  // Cache (non per la ricerca). La chiave di cache è l'URL pubblico (senza api_key).
  const cacheable = kind !== 'search';
  const cache = caches.default;
  const cacheKey = new Request(new URL(c.req.url).toString(), { method: 'GET' });
  if (cacheable) {
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, hit);
  }
  try {
    const r = await fetch(upstream, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const body = await r.text();
    const resp = new Response(body, {
      status: r.status,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': cacheable ? 'public, max-age=1800, s-maxage=3600' : 'no-store',
      },
    });
    if (cacheable && r.ok) c.executionCtx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (e) {
    return c.json({ error: 'tmdb-fetch-failed', results: [] },
      502, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  }
});

// ════════════════════════════════════════════════════════════════
// "Cosa guardare" SENZA API KEY — serie TV via TVMaze (api.tvmaze.com).
// Nessuna chiave, nessun contenuto piratato: solo metadati, copertine e
// link ufficiali. (Le classifiche film Apple non sono raggiungibili
// dall'edge Cloudflare → sezione basata su TVMaze.)
// Forma normalizzata verso il frontend:
//   { id, type:'tv', title, year, poster, rating, genres:[], overview, link }
// ════════════════════════════════════════════════════════════════
const WATCH_TTL = 'public, max-age=1800, s-maxage=86400';
// Bump per invalidare la cache edge quando cambia la logica/normalizzazione.
const WATCH_VER = '3';
async function fetchJSON(url, ms, extraHeaders) {
  const headers = { Accept: 'application/json', ...(extraHeaders || {}) };
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms || 12000) });
  if (!r.ok) throw new Error('upstream ' + r.status);
  return r.json();
}
function stripHtml(h) { return String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); }
function normTvFromTvmaze(s) {
  if (!s) return null;
  return {
    id: String(s.id),
    type: 'tv',
    title: s.name || '',
    year: (s.premiered || '').slice(0, 4),
    poster: (s.image && (s.image.original || s.image.medium)) || '',
    rating: (s.rating && s.rating.average) || null,
    genres: s.genres || [],
    overview: stripHtml(s.summary),
    link: s.officialSite || s.url || '',
  };
}
// Bacino di serie da più pagine indice TVMaze (nessuna chiave).
async function tvmazePool() {
  const pages = await Promise.all([0, 1, 2, 3].map(p => fetchJSON(`https://api.tvmaze.com/shows?page=${p}`).catch(() => [])));
  return pages.flat();
}
async function tvmazePopular() {
  const all = await tvmazePool();
  all.sort((a, b) => (b.weight || 0) - (a.weight || 0));
  return all.slice(0, 48).map(normTvFromTvmaze).filter(x => x && x.title && x.poster);
}
async function tvmazeTop() {
  const all = (await tvmazePool()).filter(s => s.rating && s.rating.average);
  all.sort((a, b) => b.rating.average - a.rating.average);
  return all.slice(0, 48).map(normTvFromTvmaze).filter(x => x && x.title && x.poster);
}
async function tvmazeSearch(q) {
  const arr = await fetchJSON(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(String(q).slice(0, 80))}`);
  return (arr || []).map(r => normTvFromTvmaze(r.show)).filter(x => x && x.title && x.poster);
}
async function tvmazeDetail(id) {
  const clean = String(id).replace(/[^0-9]/g, '').slice(0, 10);
  const s = await fetchJSON(`https://api.tvmaze.com/shows/${clean}?embed[]=cast`);
  const item = normTvFromTvmaze(s) || {};
  item.cast = (((s._embedded && s._embedded.cast) || []).slice(0, 8))
    .map(c => ({ name: c.person && c.person.name, char: c.character && c.character.name, img: (c.person && c.person.image && c.person.image.medium) || '' }))
    .filter(c => c.name);
  item.network = (s.network && s.network.name) || (s.webChannel && s.webChannel.name) || '';
  item.status = s.status || '';
  item.premiered = s.premiered || '';
  item.ended = s.ended || '';
  return item;
}
app.get('/watch', async (c) => {
  const kind = c.req.query('kind') || 'trending';
  const q = c.req.query('q') || '';
  const type = c.req.query('type');
  const id = c.req.query('id');
  const cache = caches.default;
  const cacheable = kind !== 'search';
  const _ckUrl = new URL(c.req.url); _ckUrl.searchParams.set('_wv', WATCH_VER);
  const cacheKey = new Request(_ckUrl.toString(), { method: 'GET' });
  if (cacheable) { const hit = await cache.match(cacheKey); if (hit) return new Response(hit.body, hit); }
  const send = (obj, ttl) => new Response(JSON.stringify(obj), {
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': ttl || (cacheable ? WATCH_TTL : 'no-store') },
  });
  try {
    if (kind === 'detail') {
      const out = (type === 'tv' && id) ? await tvmazeDetail(id) : { error: 'no-detail' };
      const r = send(out, 'public, max-age=3600, s-maxage=86400');
      if (cacheable && out && out.id) c.executionCtx.waitUntil(cache.put(cacheKey, r.clone()));
      return r;
    }
    if (kind === 'search') {
      const results = q.trim() ? await tvmazeSearch(q) : [];
      return send({ results }, 'no-store');
    }
    let out;
    if (kind === 'top') out = { results: await tvmazeTop() };
    else out = { results: await tvmazePopular() }; // trending / tv / default
    const r = send(out);
    if (cacheable && out.results && out.results.length) c.executionCtx.waitUntil(cache.put(cacheKey, r.clone()));
    return r;
  } catch (e) {
    return send({ error: 'watch-fetch-failed', results: [] }, 'no-store');
  }
});

// ════════════════════════════════════════════════════════════════
// /fx — tassi di cambio reali (GET pubblico, keyless, cache 12h).
// Fonte: open.er-api.com (nessuna chiave). Base USD.
// ════════════════════════════════════════════════════════════════
app.get('/fx', async (c) => {
  const cache = caches.default;
  const cacheKey = new Request(new URL(c.req.url).toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, hit);
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    const usdEur = j && j.rates && j.rates.EUR;
    const usdCny = j && j.rates && j.rates.CNY;
    const out = {
      ok: !!usdEur,
      usdEur: usdEur || null,
      usdCny: usdCny || null,
      cnyEur: (usdEur && usdCny) ? +(usdEur / usdCny).toFixed(6) : null,
      updated: (j && j.time_last_update_utc) || null,
    };
    const resp = new Response(JSON.stringify(out), {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': out.ok ? 'public, max-age=3600, s-maxage=43200' : 'no-store' },
    });
    if (out.ok) c.executionCtx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (e) {
    return c.json({ ok: false, error: 'fx-failed' }, 200, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  }
});

// ════════════════════════════════════════════════════════════════
// Catalogo streaming — letture pubbliche
//
// Sono GET e non callable di proposito: una POST non passa da
// caches.default, e il catalogo è esattamente il tipo di risposta
// che conviene servire dal bordo. Nessuna di queste risposte
// contiene URL riproducibili: quelli escono solo da /streamPlay.
// ════════════════════════════════════════════════════════════════
const STREAM_TTL = 'public, max-age=300, s-maxage=900';
// Bump per invalidare la cache edge quando cambia la normalizzazione.
const STREAM_VER = '1';

app.get('/stream', async (c) => {
  const kind = c.req.query('kind') || 'home';
  const q = c.req.query('q') || '';
  // La ricerca non si cachea: cambia a ogni tasto premuto.
  const cacheable = !(kind === 'browse' && q.trim());

  const cache = caches.default;
  const _ck = new URL(c.req.url); _ck.searchParams.set('_sv', STREAM_VER);
  const cacheKey = new Request(_ck.toString(), { method: 'GET' });
  if (cacheable) { const hit = await cache.match(cacheKey); if (hit && hit.ok) return new Response(hit.body, hit); }

  const send = (obj, status, ttl) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': ttl || (cacheable ? STREAM_TTL : 'no-store'),
    },
  });

  try {
    const db = new Firestore(c.env);
    let out;
    if (kind === 'title') out = await stream.titleBySlug(db, c.req.query('slug') || '');
    else if (kind === 'browse') out = await stream.browse(db, {
      type: c.req.query('type') || '',
      genre: c.req.query('genre') || '',
      year: c.req.query('year') || '',
      q,
    });
    else out = await stream.home(db);

    const r = send(out);
    if (cacheable) c.executionCtx.waitUntil(cache.put(cacheKey, r.clone()));
    return r;
  } catch (e) {
    const code = e && e.code === 'not-found' ? 404 : e && e.code === 'invalid-argument' ? 400 : 500;
    if (code === 500) console.error('stream:', e && e.stack);
    // Degrado morbido come /watch: la pagina mostra lo stato vuoto,
    // non una schermata di errore.
    return send({ error: (e && e.code) || 'stream-failed', results: [], hero: [], rows: [] }, code, 'no-store');
  }
});

// ── Proxy del manifest HLS ──────────────────────────────────────
//
// Le origini esterne spesso non espongono header CORS utilizzabili da
// hls.js. Proxiamo SOLO il manifest, riscrivendo i riferimenti in
// assoluto: i segmenti (migliaia di richieste) restano sull'origine e
// non consumano la quota del Worker.
//
// Come /proxyImage, la protezione è l'allowlist degli host: mai un
// relay aperto. Il gate di accesso è /streamPlay, non questo endpoint.
app.get('/streamManifest', async (c) => {
  const url = c.req.query('u');
  if (!url) return c.text('Missing u', 400);
  if (!isAllowedSource(url)) return c.text('Host not allowed', 403);

  const cache = caches.default;
  const _ck = new URL(c.req.url); _ck.searchParams.set('_sv', STREAM_VER);
  const cacheKey = new Request(_ck.toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit && hit.ok) return new Response(hit.body, hit);

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*;q=0.8',
    'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    let upstream = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        upstream = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
      } catch (fe) {
        if (attempt < 2) { await sleep(350 * (attempt + 1)); continue; }
        throw fe;
      }
      if (upstream.ok) break;
      if ((upstream.status >= 500 || upstream.status === 429) && attempt < 2) {
        await sleep(350 * (attempt + 1));
        continue;
      }
      break;
    }
    if (!upstream || !upstream.ok) {
      return new Response('Upstream error', {
        status: (upstream && upstream.status) || 502,
        headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
      });
    }

    // Le playlist annidate tornano da qui (stesso problema CORS);
    // i segmenti no.
    const self = new URL(c.req.url);
    const proxied = (abs) => `${self.origin}/streamManifest?u=${encodeURIComponent(abs)}`;
    const body = rewriteManifest(await upstream.text(), upstream.url || url, proxied);

    const resp = new Response(body, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'public, max-age=120, s-maxage=300',
        'Access-Control-Allow-Origin': '*',
      },
    });
    c.executionCtx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (e) {
    return new Response('Fetch error', {
      status: 502,
      headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
    });
  }
});

// ════════════════════════════════════════════════════════════════
// Endpoint callable (POST /<nomeFunzione>)
// ════════════════════════════════════════════════════════════════
// Lettura admin
app.post('/getAdminProducts', callable(admin.getAdminProducts, { auth: 'admin' }));
app.post('/getAdminOrders',   callable(admin.getAdminOrders,   { auth: 'admin' }));
app.post('/getAdminStats',    callable(admin.getAdminStats,    { auth: 'admin' }));
// Scrittura admin
app.post('/saveProduct',        callable(admin.saveProduct,        { auth: 'admin' }));
app.post('/updateAdminProduct', callable(admin.updateAdminProduct, { auth: 'admin' }));
app.post('/deleteAdminProduct', callable(admin.deleteAdminProduct, { auth: 'admin' }));
app.post('/updateAdminOrder',   callable(admin.updateAdminOrder,   { auth: 'admin' }));
app.post('/batchSetGender',     callable(admin.batchSetGender,     { auth: 'admin' }));
app.post('/migratePrivateFields', callable(admin.migratePrivateFields, { auth: 'admin' }));
// Checkout
app.post('/createPaymentIntent', callable(checkout.createPaymentIntent, { auth: 'required' }));
app.post('/validateOrder',       callable(checkout.validateOrder,       { auth: 'required' }));
// Webhook Stripe: niente CORS né token Firebase, lo autentica la firma Stripe.
app.post('/stripeWebhook', async (c) => {
  const raw = await c.req.text();
  const r = await checkout.stripeWebhook(raw, c.req.header('stripe-signature') || '', {
    env: c.env, db: new Firestore(c.env),
    waitUntil: (p) => { try { c.executionCtx.waitUntil(p); } catch (_) { return p; } },
  });
  return c.json(r.body, r.status);
});
// Email tracking al cliente (admin via allowlist email)
// PayPal automatico (Checkout Orders v2): crea → reindirizza → incassa al ritorno
app.post('/paypalConfig',        callable(checkout.paypalConfig,        { auth: 'none' }));
app.post('/createPaypalOrder',   callable(checkout.createPaypalOrder,   { auth: 'required' }));
app.post('/capturePaypalOrder',  callable(checkout.capturePaypalOrder,  { auth: 'required' }));
// Tracking automatico: giro manuale dall'admin (quello automatico è il cron)
app.post('/trackingSync',        callable(tracking.trackingSyncNow,     { auth: 'admin' }));
app.post('/sendTrackingEmail',   callable(checkout.sendTrackingEmail,   { auth: 'adminEmail' }));
app.post('/track17',             callable(checkout.track17,             { auth: 'required' }));
// Email conferma ordine al cliente (utente autenticato)
app.post('/sendOrderEmail',      callable(checkout.sendOrderEmail,      { auth: 'required' }));
// LFPoints: riscatto premi e accredito inviti (prima scritti dal browser)
app.post('/claimReward',         callable(loyalty.claimReward,          { auth: 'required' }));
app.post('/claimReferrals',      callable(loyalty.claimReferrals,       { auth: 'required' }));
// Agente d'acquisto (agente.html): cliente e agente, i permessi li decide l'azione
app.post('/agente', callable(agente.agente, { auth: 'required', noAnonymous: true }));
app.get('/agenteConfig', async (c) => c.json(await agente.configPubblica(c.env), 200, { 'Cache-Control': 'public, max-age=60' }));
app.get('/agenteNegozio', async (c) => c.json(await agente.negozio(c.env), 200, { 'Cache-Control': 'public, max-age=60' }));
// Catalogo shop su Cloudflare KV (pubblicato dall'admin)
app.post('/publishCatalog',      callable(catalog.publishCatalog,       { auth: 'adminEmail' }));
app.post('/markCatalogDirty',    callable(catalog.markCatalogDirty,     { auth: 'adminEmail' }));
app.post('/catalogMergeNew',     callable(catalog.catalogMergeNew,      { auth: 'adminEmail' }));
app.post('/catalogAlbums',       callable(catalog.catalogAlbums,        { auth: 'adminEmail' }));
// Ricerca per foto: serve un utente (anche ospite anonimo) per il limite per persona
app.post('/visualSearch',        callable(visual.visualSearch,          { auth: 'required' }));
app.post('/remindersRun',        callable((_d, { env, db }) => reminders.runReminders(env, db), { auth: 'adminEmail' }));
app.post('/photoScanStep',       callable((_d, { env, db }) => daily.photoScanStep(env, db), { auth: 'adminEmail' }));
app.post('/morningRun',          callable((_d, { env, db }) => daily.runMorning(env, db), { auth: 'adminEmail' }));
// Link "non voglio più promemoria" delle email carrello (firmato, niente login)
app.get('/unsubscribe', async (c) => {
  let ok = false;
  try { ok = await reminders.unsubscribe(c.env, new Firestore(c.env), c.req.query('u'), c.req.query('k')); } catch (_) {}
  const msg = ok ? 'Fatto: non riceverai più promemoria sul carrello.' : 'Link non valido o scaduto.';
  return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LilloFind</title><body style="font-family:Arial,sans-serif;background:#f5f2ec;color:#23231f;display:flex;min-height:90vh;align-items:center;justify-content:center;padding:16px;"><div style="background:#fff;border:1px solid #e7e2d8;border-radius:16px;padding:28px;max-width:420px;text-align:center;"><h1 style="font-size:20px;">LilloFind</h1><p>${msg}</p><a href="https://lillofind.shop/" style="color:#6f7552;">Torna allo shop</a></div></body>`, ok ? 200 : 400);
});
app.post('/sendAccountEmail',    callable(checkout.sendAccountEmail,    { auth: 'required' }));
app.post('/sendCredentialsEmail', callable(checkout.sendCredentialsEmail, { auth: 'adminEmail' }));
// Diagnostica invio email (admin via allowlist email)
app.post('/sendTestEmail',       callable(checkout.sendTestEmail,       { auth: 'adminEmail' }));
// Scraper (admin via allowlist email — non richiede FIREBASE_SERVICE_ACCOUNT)
app.post('/yupooFetch',   callable(scrapers.yupooFetch,   { auth: 'adminEmail' }));
app.post('/yupooAnalyze', callable(scrapers.yupooAnalyze, { auth: 'adminEmail' }));
app.post('/uploadImage',  callable(scrapers.uploadImage,  { auth: 'adminEmail' }));
app.post('/parseQuotation', callable(scrapers.parseQuotation, { auth: 'adminEmail' }));

// Streaming: la riproduzione è l'unico punto da cui esce un URL
// riproducibile, quindi è l'unica rotta del catalogo dietro login.
app.post('/streamPlay',       callable(stream.play,       { auth: 'required', noAnonymous: true }));

app.post('/streamSaveTitle',   callable(stream.saveTitle,   { auth: 'adminEmail' }));
app.post('/streamDeleteTitle', callable(stream.deleteTitle, { auth: 'adminEmail' }));
app.post('/streamAdminList',   callable(stream.adminList,   { auth: 'adminEmail' }));
app.post('/streamAdminTitle',  callable(stream.adminTitle,  { auth: 'adminEmail' }));
app.post('/streamSaveHome',    callable(stream.saveHome,    { auth: 'adminEmail' }));
app.post('/streamImportMeta',  callable(stream.importMeta,  { auth: 'adminEmail' }));

// fetch = API HTTP (Hono); scheduled = cron di wrangler.toml [triggers]:
//   ogni 4 ore   tracking spedizioni, novità nel catalogo pubblicato,
//                promemoria carrello e ordini non pagati
//   CRON_SCAN    un gruppo di prodotti al controllo foto rotte
//   CRON_MORNING promemoria abbonamenti + riepilogo del mattino all'admin
const CRON_SCAN = '*/15 * * * *', CRON_MORNING = '41 5 * * *';
export default {
  fetch: (req, env, ctx) => app.fetch(req, env, ctx),
  async scheduled(event, env, ctx) {
    const db = new Firestore(env);
    if (event && event.cron === CRON_SCAN) {
      ctx.waitUntil(daily.photoScanStep(env, db).then((r) => { if (r && (r.hidden || r.done)) console.log('cron foto:', JSON.stringify(r)); }).catch((e) => console.error('cron foto:', e && e.stack || e)));
      return;
    }
    if (event && event.cron === CRON_MORNING) {
      ctx.waitUntil(daily.runMorning(env, db).then((r) => console.log('cron mattino:', JSON.stringify(r))).catch((e) => console.error('cron mattino:', e && e.stack || e)));
      return;
    }
    ctx.waitUntil(tracking.syncTracking(env, db).catch((e) => console.error('cron tracking:', e && e.stack || e)));
    ctx.waitUntil(catalog.mergeNewProducts(env, db).then((r) => { if (r && r.added) console.log('cron catalogo: +' + r.added + ' novità'); }).catch((e) => console.error('cron catalogo:', e && e.stack || e)));
    ctx.waitUntil(reminders.runReminders(env, db).then((r) => console.log('cron promemoria:', JSON.stringify(r))).catch((e) => console.error('cron promemoria:', e && e.stack || e)));
  },
};

// deploy trigger: attiva email conferma ordine + tracking (build)
