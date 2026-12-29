// ══════════════════════════════════════════════════════════════════
// LILLOFIND — smoke test del frontend (gira in CI su ogni PR e su main)
//   node smoke.mjs            (dalla cartella tests/smoke, dopo npm ci)
// Serve il sito in locale, sostituisce Firebase con dati finti (niente rete,
// niente quota Firestore) e controlla in chiaro e in dark, a 390 e 1280px:
//   · nessun errore JavaScript
//   · nessuno scroll orizzontale
//   · contrasto WCAG AA su tutto il testo visibile
//   · le viste principali si aprono (home, shop, prodotto, carrello, LFPoints, profilo)
// In caso di errore salva gli screenshot in tests/smoke/out/ (con SHOTS=1 quelli di tutte le viste).
// ══════════════════════════════════════════════════════════════════
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.join(HERE, 'out');
const CONTRAST = fs.readFileSync(path.join(HERE, 'contrast.js'), 'utf8');

// Aggiornamento forzato: LF_BUILD in prima.html deve coincidere con version.json,
// altrimenti ogni visitatore ricaricherebbe la pagina una volta per sessione.
{
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).build;
  const m = fs.readFileSync(path.join(ROOT, 'prima.html'), 'utf8').match(/window\.LF_BUILD='([^']+)'/);
  if (!m || m[1] !== v) { console.error(`✗ version.json (${v}) e LF_BUILD in prima.html (${m && m[1]}) non coincidono`); process.exit(1); }
}

// ── server statico ────────────────────────────────────────────────
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
// index.html parla con il codice VERO del Worker (handlers/agente.js), su un
// Firestore in memoria: qui si prova il giro intero, cliente e agente.
let agenteMod = null, agDb = null; const agKv = {}, agEnv = { ADMIN_EMAILS: '', CATALOG: { put: async (k, v) => { agKv[k] = v; }, get: async (k) => (agKv[k] ? JSON.parse(agKv[k]) : null) } };
// un negozio Shopify finto: il Worker vero lo legge con fetch
const vero = globalThis.fetch;
globalThis.fetch = async (u, o) => (String(u).startsWith('https://fornitore.test/') ? new Response(JSON.stringify(/cart\.js/.test(u) ? { currency: 'USD' } : { products: ['Felpa liscia', 'Berretto'].map((title, i) => ({ id: i + 1, title, handle: 'a' + i, vendor: 'Fornitore', product_type: '', options: [{ name: 'Size', position: 1, values: ['M'] }], variants: [{ option1: 'M', price: '20.00', grams: 500, available: true }], images: [] })) })) : vero(u, o));
async function apiAgente(req, res) {
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/__w/agenteNegozio') return json(await agenteMod.negozio(agEnv));
  if (req.url === '/__w/agenteConfig') return json(await agenteMod.configPubblica(agEnv));
  let b = ''; for await (const c of req) b += c;
  const { uid, data } = JSON.parse(b), token = { email: uid + '@x.it', email_verified: true, admin: uid === 'capo' };
  try { json({ result: await agenteMod.agente(data, { env: agEnv, db: agDb, ip: '1', auth: { uid, email: token.email, token } }) }); }
  catch (e) { json({ error: e.message, code: e.code || String(e.stack) }); }
}
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/__w/')) return apiAgente(req, res);
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ── dati finti ────────────────────────────────────────────────────
const img = (c) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="${c}"/><circle cx="300" cy="340" r="160" fill="#ffffff30"/></svg>`);
const now = Math.floor(Date.now() / 1000);
const COLORS = ['#3b4a5a', '#5a4a3b', '#2f3b2f', '#6b6b6b', '#4a3b5a', '#3b5a55'];
const PRODUCTS = [
  ['Barbour', 'Giacca Transport Wax 130th Anniversary', 'Giacche', 129, ['XS', 'S', 'M', 'L', 'XL', 'XXL'], 1],
  ['Stone Island', 'Overseas purchase of brand new authentic Stone Island crinkle reps jacket for men and women! 100% quality 正品代购', 'Giacche', 149, ['S', 'M', 'L'], 90],
  ['Nike', 'Air Force 1 Low White', 'Sneakers', 89, ['40', '41', '42', '43', '44'], 3],
  ['Ralph Lauren', 'Polo Custom Fit Navy', 'Polo', 49, ['S', 'M', 'L', 'XL'], 30],
  ['Carhartt', 'Detroit Jacket Brown', 'Giacche', 99, ['M', 'L'], 60],
  ['Lacoste', 'Felpa Half Zip Grigio', 'Felpe', 59, ['S', 'M', 'L'], 70],
  ['Stussy', 'Hoodie Basic Logo', 'Felpe', 69, ['S', 'M', 'L', 'XL'], 2],
  ['Adidas', 'Samba OG White Black', 'Sneakers', 79, ['39', '40', '41', '42'], 80],
  // Nome e marchio come li scrive un fornitore malizioso (o maldestro):
  // virgolette, backslash e HTML non devono rompere la pagina né eseguire niente.
  ['Br"and <b>X</b>', 'Giacca "Pro" l\'ultima \\ <img src=x onerror="window.__xss=1">', 'Giacche', 59, ['M', '<i>L</i>'], 4],
].map(([brand, name, category, price, sizes, days], i) => ({
  id: 'p' + i, brand, name, category, price, sizes, imageUrl: img(COLORS[i % COLORS.length]),
  createdAt: { seconds: now - days * 86400 }, ...(i === 5 ? { soldOut: true } : {}), ...(i === 4 ? { stock: 2 } : {}),
  ...(i === 3 ? { style: 'Old Money' } : {}),
  ...(i === 8 ? { description: '<script>window.__xss=2</script>Ottima <b>giacca</b><img src=x onerror="window.__xss=3">', model: 'M"1<i>' } : {}),
}));
const REVIEWS = [{ productId: 'p0', rating: 5, text: 'Giacca arrivata perfetta, taglia giusta.', userName: 'Marco', createdAt: { seconds: now - 5000 } }];
const CART = JSON.stringify([{ id: 'p0', name: PRODUCTS[0].name, price: 129, qty: 1, size: 'M', brand: 'Barbour', img: PRODUCTS[0].imageUrl }]);

const FIREBASE_STUB = `
const PRODUCTS=${JSON.stringify(PRODUCTS)}, REVIEWS=${JSON.stringify(REVIEWS)};
const mk=(id,d)=>({id,data:()=>d,exists:()=>!!d});
const snap=a=>({docs:a,size:a.length,empty:!a.length,forEach:f=>a.forEach(f)});
const user={uid:'u1',email:'test@example.it',displayName:'Test',isAnonymous:false,emailVerified:true,getIdToken:async()=>''};
const udoc={email:'test@example.it',displayName:'Giulia Rossi',lfpoints:120,totalSpent:120,preferredSize:'M',preferredBrands:[],createdAt:{seconds:1700000000}};
window.__fb={db:{},auth:{currentUser:user},functions:{},
  collection:(db,n)=>({n,path:n}),doc:(db,n,id)=>({n,id,path:n+'/'+id}),query:c=>c,where:()=>({}),orderBy:()=>({}),limit:()=>({}),startAfter:()=>({}),
  getDocs:async c=>snap(c.n==='products'?PRODUCTS.map(p=>mk(p.id,p)):c.n==='reviews'?REVIEWS.map((r,i)=>mk('r'+i,r)):[]),
  getDoc:async r=>r.n==='users'?mk(r.id,udoc):r.n==='products'?mk(r.id,PRODUCTS.find(p=>p.id===r.id)||null):mk(r.id,null),
  onAuthStateChanged:(a,cb)=>{setTimeout(()=>cb(user),20);return()=>{};},
  serverTimestamp:()=>({seconds:Math.floor(Date.now()/1000)}),deleteField:()=>null,
  updateDoc:async()=>{},setDoc:async()=>{},addDoc:async()=>({id:'x'}),deleteDoc:async()=>{},
  writeBatch:()=>({set(){},update(){},delete(){},commit:async()=>{}}),httpsCallable:()=>async()=>({data:{}}),
  signInAnonymously:async()=>({user:{uid:'anon',isAnonymous:true}}),getRedirectResult:async()=>null,signOut:async()=>{},
  GoogleAuthProvider:function(){},EmailAuthProvider:{credential(){}},_googleProvider:{}};
window.LF_WORKER_BASE='https://worker.invalid';
window.lfCallable=()=>async()=>({data:{}});
`;
const AGENTE_STUB = `
let cb=()=>{}; const chi=u=>{window.__fb.auth.currentUser=u?{uid:u,email:u+'@x.it',displayName:u,isAnonymous:false}:null;cb(window.__fb.auth.currentUser);return{user:window.__fb.auth.currentUser}};
window.__chi=chi;
window.__fb={db:{},auth:{currentUser:null},doc:(d,n,i)=>({n,i}),getDoc:async()=>({exists:()=>true}),setDoc:async()=>{},updateDoc:async()=>{},addDoc:async()=>{},collection:()=>({}),updateProfile:async()=>{},sendPasswordResetEmail:async()=>{},serverTimestamp:()=>0,
  onAuthStateChanged:(a,f)=>{cb=f;setTimeout(()=>f(null),20)},signInWithEmailAndPassword:async(a,m,p)=>{if(p!=='segreta')throw Object.assign(new Error('x'),{code:'auth/invalid-credential'});return chi(m.split('@')[0])},signOut:async()=>chi(null)};
window.LF_WORKER_BASE=location.origin+'/__w';
window.lfCallable=()=>async(data)=>{const j=await(await fetch('/__w/agente',{method:'POST',body:JSON.stringify({uid:window.__fb.auth.currentUser.uid,data})})).json();if(j.error)throw Object.assign(new Error(j.error),{code:j.code});return{data:j.result}};
`;
const CHART_STUB = 'window.Chart=function(){return{destroy(){},update(){},resize(){},data:{datasets:[]}}};window.Chart.register=function(){};';
const STRIPE_STUB = 'window.Stripe=function(){const el={mount(){},on(){},unmount(){},destroy(){}};return{elements:()=>({create:()=>el,getElement:()=>el}),confirmCardPayment:async()=>({})};};';

// ── controlli ─────────────────────────────────────────────────────
// Eccezioni note al contrasto: loghi di marchi (WCAG li esclude) e decorazioni.
const AA_IGNORE = (x) => /foot-wordmark/.test(x.cls) || /^0[1-9]$/.test(x.t) || /^(PAY|PAL|Pay|Pal)$/.test(x.t)
  || /SVGAnimatedString/.test(x.cls); // testo dentro un SVG = logo/icona
const failures = [];
fs.rmSync(OUT, { recursive: true, force: true });

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});

async function run(pageFile, steps, { width, theme, cart = CART, extra = {} }) {
  const mobile = width < 600;
  // niente service worker: qui il Worker finto è sullo stesso dominio e finirebbe in cache, online no
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(BASE)) {
      if (/\/firebase\.js(\?|$)/.test(u)) return route.fulfill({ contentType: 'text/javascript', body: pageFile === 'index.html' ? AGENTE_STUB : FIREBASE_STUB });
      return route.continue();
    }
    if (/js\.stripe\.com/.test(u)) return route.fulfill({ contentType: 'text/javascript', body: STRIPE_STUB });
    if (/chart(\.umd)?(\.min)?\.js/i.test(u)) return route.fulfill({ contentType: 'text/javascript', body: CHART_STUB });
    return route.abort(); // niente rete esterna: font, Firestore, Worker, analytics
  });
  await ctx.addInitScript(([cart, theme, extra]) => {
    try {
      ['lf_cookie', 'lf_promo_group', 'lf_onboarded', 'lf_pwa_dismiss'].forEach(k => localStorage.setItem(k, '1'));
      localStorage.setItem('lf_cart', cart); localStorage.setItem('lf_theme', theme);
      Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, v));
    } catch (_) {}
  }, [cart, theme, extra]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Motivo di prova' : undefined));
  await page.goto(BASE + '/' + pageFile, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  for (const [name, js, expect] of steps) {
    const tag = `${pageFile} ${name} ${width}px ${theme}`;
    if (js) { try { await page.evaluate(js); } catch (e) { errors.push(`step ${name}: ${e.message}`); } await page.waitForTimeout(700); }
    const problems = [];
    if (expect) { const ok = await page.evaluate(expect).catch(() => false); if (!ok) problems.push('controllo vista fallito: ' + expect); }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflow > 1) problems.push(`scroll orizzontale di ${overflow}px`);
    const aa = (await page.evaluate(CONTRAST)).filter(x => !AA_IGNORE(x));
    aa.slice(0, 8).forEach(x => problems.push(`contrasto ${x.ratio}:1 (${x.px}px) "${x.t}" ${x.id || x.cls}`));
    if (errors.length) problems.push(...errors.splice(0).map(e => 'errore JS: ' + e));
    if (process.env.SHOTS) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, 'vista_' + tag.replace(/[^a-z0-9]+/gi, '_') + '.png') }).catch(() => {}); }
    if (problems.length) {
      failures.push([tag, problems]);
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, tag.replace(/[^a-z0-9]+/gi, '_') + '.png'), fullPage: true }).catch(() => {});
      console.log('✗', tag); problems.forEach(p => console.log('    ' + p));
    } else console.log('✓', tag);
  }
  await ctx.close();
}

const INDEX = [
  ['home', null, "document.querySelectorAll('#home-prods .pcard').length>0"],
  // ricerca della home: suggerimenti mentre scrivi, Invio porta ai risultati dello shop
  ['ricerca home', "(async()=>{const i=document.getElementById('home-search-in');i.value='barbour';homeSuggest(i.value);await new Promise(r=>setTimeout(r,300));})()", "document.querySelector('#home-search-drop.open [data-open-pid]')!==null"],
  ['shop', "document.getElementById('home-search').requestSubmit()", "document.querySelector('#pg-shop.on')!==null && document.getElementById('shop-search').value==='barbour' && document.querySelectorAll('#pg-shop .pcard').length>0"],
  // la scheda deve poter scorrere (su PC un overflow:hidden nascondeva "Aggiungi al carrello")
  ['prodotto', "openProduct('p0')", "document.getElementById('prod-modal').classList.contains('open') && /auto|scroll/.test(getComputedStyle(document.querySelector('#prod-modal .modal-box')).overflowY)"],
  // i click veri (data-* + un solo listener, niente onclick con dentro i dati)
  ['click card', "closeProd();showPg('shop');document.querySelector('#pg-shop .pcard').click()", "document.getElementById('prod-modal').classList.contains('open')"],
  ['prodotto ostile', "closeProd();openProduct('p8')", "document.getElementById('prod-modal').classList.contains('open') && !window.__xss && /Giacca/.test(document.getElementById('prod-modal').textContent)"],
  ['condividi/guida taglie', "document.querySelector('#prod-modal [data-act=sizeguide]').click()", "!window.__xss"],
  // acquisto dalla scheda: senza taglia avvisa e non apre altre finestre; con la taglia aggiunge subito
  ['aggiungi senza taglia', "(async()=>{document.getElementById('lf-sizeguide')?.remove();closeProd();openProduct('p0');await new Promise(r=>setTimeout(r,500));document.querySelector('#prod-modal [data-act=buy]').click();})()", "document.getElementById('pd-sz-err').style.display==='block' && document.getElementById('prod-modal').classList.contains('open') && !document.getElementById('size-picker-modal').classList.contains('open')"],
  ['aggiungi con taglia', "document.querySelector('#pd-sizes .pd-sz[data-v=M]').click();document.querySelector('#prod-modal [data-act=buy]').click()", "document.querySelector('#pd-sizes .pd-sz.on')?.dataset.v==='M' && JSON.parse(localStorage.getItem('lf_cart')||'[]').some(i=>i.id==='p0'&&i.size==='M')"],
  ['carrello', "closeProd();showPg('cart')", "document.querySelector('#pg-cart.on')!==null && !window.__xss && [...document.querySelectorAll('#pg-cart .ct-opt')].some(e=>/Colore/.test(e.textContent))"],
  ['lfpoints', "showPg('lfpoints')", "document.querySelector('#pg-lfpoints.on')!==null"],
  ['profilo', "showPg('profile')", "document.querySelector('#pg-profile.on')!==null"],
  // ricerca per foto: i prodotti arrivano già dal Worker (matches), anche con nomi ostili
  ['ricerca per foto', `(async()=>{
    window.lfCallable=()=>async()=>({data:{found:true,label:'Hoodie Stussy nera',category:'Felpa con Cappuccio',brand:'Stussy',colors:['Nero'],
      matches:[{id:'p6',name:'Hoodie Basic Logo',brand:'Stussy',price:69,imageUrl:'',match:'same'},
               {id:'p8',name:'Giacca <img src=x onerror="window.__xss=4">',brand:'Br"and',price:59,imageUrl:'',match:''}]}});
    showPg('home'); openVisualSearch();
    const cv=document.createElement('canvas'); cv.width=cv.height=40; cv.getContext('2d').fillRect(0,0,40,40);
    const blob=await new Promise(r=>cv.toBlob(r,'image/png'));
    const dt=new DataTransfer(); dt.items.add(new File([blob],'foto.png',{type:'image/png'}));
    const inp=document.getElementById('vs-file'); inp.files=dt.files; inp.dispatchEvent(new Event('change'));
  })()`, "document.querySelectorAll('#vs-modal .vs-card').length===2 && /Identico/.test(document.getElementById('vs-modal').textContent) && !window.__xss"],
];
// Anteprima del nuovo sito (agente d'acquisto): tutto il giro, dal link al pacco
const inv = (f) => `document.querySelector('#v [data-f=${f}]').requestSubmit()`;
const clicca = (q) => `document.querySelector('${q}').click()`;
const vai = (h, q) => `location.hash='#/${h}'` + (q ? `;setTimeout(()=>{${q}},450)` : '');
const metti = (o) => Object.entries(o).map(([k, v]) => `document.querySelector('#v [name=${k}]').${v === true ? 'checked=true' : 'value=' + JSON.stringify(v)};`).join('');
const testo = (t) => `document.getElementById('v').innerText.replace(/\\u00a0/g,' ').includes(${JSON.stringify(t)})`;
const metti2 = "(()=>{const f=document.querySelector('[data-f=negL]');f.url.value='https://fornitore.test/collections/tutto';f.requestSubmit()})()";
const AGENTE = [
  ['home', null, "document.querySelectorAll('.srv>div').length===4"],
  ['stima', "location.hash='#/stima';", "document.querySelector('[data-l]').offsetHeight===0 && document.querySelector('[data-p]').offsetHeight>0"],
  ['stima calcolata', metti({ g: '2000' }) + inv('stima'), testo('22,00')],
  ['stima volumetrica', metti({ g: '1000', a: '60', b: '40', c: '30' }) + inv('stima'), testo('122,00')],
  ['tabella prezzi', "location.hash='#/stima'", testo('Fino a 2 kg') + '&&' + testo('22,00') + '&&' + testo('62,00').replace('62', '52')],
  ['chiedi con una foto', "(async()=>{location.hash='#/';" + "const c=document.createElement('canvas');c.width=c.height=60;c.getContext('2d').fillRect(0,0,60,60);const b=await new Promise(r=>c.toBlob(r));const d=new DataTransfer();d.items.add(new File([b],'a.png',{type:'image/png'}));const i=document.getElementById('foto');i.files=d.files;i.dispatchEvent(new Event('change'));" + "})()", "!!document.querySelector('#v [data-f=richiesta] #fo img')"],
  ['chiedi senza accesso', metti({ nome: 'Giacca di lana verde', url: 'https://www.example.com/giacca', bu: '60', ok: true }) + inv('richiesta'), "location.hash==='#/accedi'"],
  ['link di un altro sito', "location.hash='#/';" + 'setTimeout(()=>{' + metti({ q: 'https://www.example.com/scarpe' }) + inv('cerca') + '},300)', "document.querySelector('#v [name=url]').value==='https://www.example.com/scarpe'"],
  ['ricerca per nome', "location.hash='#/';" + 'setTimeout(()=>{' + metti({ q: 'giacca <img src=x onerror=window.__xss=1>' }) + inv('cerca') + '},200)', testo('sui mercati online') + '&&!window.__xss'],
  ['link', metti({ q: 'guarda https://item.taobao.com/item.htm?id=123&x="><b>' }) + inv('cerca'), testo('Link di Taobao riconosciuto')],
  ['copie rifiutate', metti({ nome: 'Scarpe replica 1:1', cny: '100', ok: true }) + inv('art'), testo('Le copie e le imitazioni')],
  ['foto e prezzo', "(async()=>{const c=document.createElement('canvas');c.width=c.height=60;c.getContext('2d').fillRect(0,0,60,60);const b=await new Promise(r=>c.toBlob(r));const d=new DataTransfer();d.items.add(new File([b],'a.png',{type:'image/png'}));const i=document.querySelector('[data-ff]');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));" + metti({ cny: '100' }) + "document.querySelector('#v [name=cny]').dispatchEvent(new Event('input',{bubbles:true}))})()", "document.querySelectorAll('#fo img').length===1&&" + testo('12,80') + "&&document.querySelectorAll('.pas li').length===3"],
  ['carrello', metti({ nome: 'Giacca <b>velluto</b>', cny: '100', q: '2', tg: 'L', col: 'marrone', ok: true }) + inv('art'), testo('25,60') + '&&' + testo('<b>velluto</b>') + '&&' + testo('Ora non paghi nulla')],
  ['serve accesso', clicca('[data-ord]'), "!!document.querySelector('[data-f=accesso]')"],
  ['password sbagliata', metti({ mail: 'mario@x.it', pw: 'errata' }) + inv('accesso'), testo('Email o password sbagliate')],
  ['accesso', metti({ mail: 'mario@x.it', pw: 'segreta' }) + inv('accesso'), testo('Invia la richiesta')],
  ['richiesta inviata', clicca('[data-ord]'), testo('Stiamo controllando il prezzo') + '&&!document.querySelector("[data-bon]")'],
  ['pannello chiuso al cliente', "location.hash='#/gestione'", testo('solo per l\'agente')],
  ['agente valuta', "__chi('capo')", "!!document.querySelector('[data-f=prezzo]')&&" + testo('mario@x.it')],
  ['foto del cliente', clicca('[data-vf]'), "!!document.querySelector('.qc img')"],
  ['prezzo senza controllo', metti({ me: '26', cm: '3', cs: '1.5' }) + inv('prezzo'), testo('Prima controlla')],
  ['prezzo mandato', metti({ ok: true }) + inv('prezzo'), testo('Nessuna richiesta da valutare')],
  ['cliente vede il prezzo', "__chi('mario');location.hash='#/account/ordini'", testo('30,50') + "&&!!document.querySelector('[data-bon]')&&!document.querySelector('[data-pp]')"],
  ['bonifico', clicca('[data-bon]'), testo('IE06 SUMU') + '&&' + testo('Aspettiamo il bonifico')],
  ['agente incassa', "__chi('capo');location.hash='#/gestione';setTimeout(()=>" + clicca('[data-gt=pagamenti]') + ',450)', testo('causale')],
  ['soldi ricevuti', clicca('[data-az^=ricevuto]'), testo('Nessun pagamento in attesa')],
  ['agente chiede la differenza', clicca('[data-gt=ordini]') + ";window.prompt=(m)=>/euro/.test(m)?'2,5':'Il venditore ha alzato il prezzo.';" + clicca('[data-con]'), testo('Nessun ordine da comprare')],
  ['cliente vede la differenza', "__chi('mario');" + vai('account/ordini', clicca('[data-os=differenza]')), testo('Servono altri 2,50') + "&&!!document.querySelector('[data-az^=rifiutaConguaglio]')"],
  ['paga la differenza', clicca('[data-bon]'), testo('Bonifico di 2,50')],
  ['differenza ricevuta', "__chi('capo');" + vai('gestione', clicca('[data-gt=pagamenti]') + ';' + clicca('[data-az^=ricevuto]')), testo('Nessun pagamento in attesa')],
  ['agente fa una domanda', clicca('[data-gt=ordini]') + ";window.prompt=()=>'Va bene in blu?';" + clicca('[data-dom]'), testo('Aspetti la risposta')],
  ['cliente risponde', "__chi('mario');" + vai('account/ordini', clicca('[data-os=""]') + ';' + metti({ t: 'Va bene' }).replace("#v [name=t]", "#v [data-f=risposta] [name=t]") + inv('risposta')), "!document.querySelector('[data-f=risposta]')"],
  ['agente compra', "__chi('capo');" + vai('gestione', clicca('[data-gt=ordini]') + ';' + clicca('[data-az^=comprato]')), "!!document.querySelector('[data-f=arrivo]')&&" + testo('Risposta: Va bene')],
  ['venditore ha spedito', clicca('[data-az^=venditoreSpedito]'), testo('In viaggio verso il magazzino')],
  ['agente senza foto', metti({ g: '1600' }) + inv('arrivo'), testo('Carica almeno una foto')],
  ['agente riceve', "(async()=>{const c=document.createElement('canvas');c.width=c.height=60;const x=c.getContext('2d');x.fillStyle='#fc0';x.fillRect(0,0,60,60);const b=await new Promise(r=>c.toBlob(r));const d=new DataTransfer();d.items.add(new File([b],'a.png',{type:'image/png'}));document.querySelector('[data-f=arrivo] [name=ph]').files=d.files;" + inv('arrivo') + '})()', testo('Nessun ordine da comprare')],
  ['magazzino', "__chi('mario');location.hash='#/account/magazzino'", testo('22,00') + "&&!!document.querySelector('.qc img')"],
  ['indirizzo', inv('pacco'), "!!document.querySelector('[data-f=addr]')"],
  ['pacco', metti({ nome: 'Mario Rossi', via: 'Via Roma 1', cap: '47900', citta: 'Rimini', provincia: 'RN', telefono: '3331234567' }) + inv('addr') + ';setTimeout(()=>' + inv('pacco') + ',300)', "location.hash==='#/account/pacchi'&&" + testo('Da pagare')],
  ['pacco bonifico', clicca('[data-bon]'), testo('IE06 SUMU')],
  ['agente pesa', "__chi('capo');location.hash='#/gestione';setTimeout(()=>" + clicca('[data-gt=pagamenti]') + ',350);setTimeout(()=>' + clicca('[data-az^=ricevuto]') + ',450)', testo('Nessun pagamento in attesa')],
  ['pacco pesato', clicca('[data-gt=pacchi]') + ';' + metti({ g: '1440' }) + inv('pesa'), "!!document.querySelector('[data-f=parte]')&&" + testo('Rimborsi (1)')],
  ['pacco spedito', metti({ tr: 'JD0123456789' }) + inv('parte'), testo('Nessun pacco da spedire')],
  // il pulsante «Importa nel sito nuovo» dell'admin apre direttamente questa scheda
  ['gestione dal link admin', "location.hash='#/gestione/articoli'", "location.hash==='#/gestione'&&!!document.querySelector('[data-f=csv]')"],
  ['articolo nuovo', clicca('[data-gt=articoli]') + ';' + metti({ nome: 'Cappello di lana', eu: '12.5', g: '200', tg: 'Unica', url: 'https://detail.1688.com/segreto', ok: true }) + inv('nuovo'), testo('I tuoi articoli')],
  // CSV come lo salva Excel in italiano: punto e virgola, virgola nei decimali, virgolette, Windows-1252
  ['negozio da CSV', "(()=>{const t='codice;nome;marca;fattura;categoria;prezzo;peso_g;taglie;colori;foto;link;originale\\r\\nX1;\"Sciarpa \"\"lunga\"\"; lana\";;;Accessori;1.012,50;250;Unica;Nero,Blu;;;s\u00ec\\r\\nX2;Felpa Nike;;;Felpe;30;700;M;;;;s\u00ec\\r\\nX2;;;;;;;L;;;;\\r\\nX3;Cintura;;;Accessori;15;;;;;;\\r\\n';const d=new DataTransfer();d.items.add(new File([Uint8Array.from(t,c=>c.charCodeAt(0))],'a.csv'));document.querySelector('[data-f=csv] [name=file]').files=d.files;document.querySelector('[data-f=csv]').requestSubmit()})()", "document.querySelectorAll('[data-sel]').length===3&&document.querySelectorAll('[data-sel]:checked').length===2&&document.getElementById('imn').textContent==='Metti 2 nel Negozio'&&" + testo('M, L') + '&&' + testo('300 g (stima)')],
  ['CSV senza conferma', inv('metti'), testo('Conferma di aver controllato')],
  ['CSV nel Negozio', "document.querySelector('[data-f=metti] [name=ok]').checked=true;" + inv('metti'), "/1 aggiunto, 0 già presenti, 1 scartato/.test(document.getElementById('csvr').textContent)&&/Felpa Nike.*fattura/.test(document.getElementById('csvr').textContent)&&/Sciarpa \"lunga\"; lana/.test(document.getElementById('v').textContent)&&/1\\.?012,50/.test(document.getElementById('v').textContent)"],
  ['negozio da link', metti2, "document.querySelectorAll('[data-sel]').length===2&&!document.querySelector('[data-sel]:checked')&&" + testo('1 USD in euro')],
  ['prezzi con ricarico', "for(const[n,x]of[['ric','50'],['cam','0,9']]){const i=document.querySelector('[data-f=metti] [name='+n+']');i.value=x;i.dispatchEvent(new Event('input',{bubbles:true}))}" + clicca('[data-tutti="1"]'), testo('27,00') + "&&document.getElementById('imn').textContent==='Metti 2 nel Negozio'"],
  ['chiudo anteprima', clicca('[data-chiudi]'), "!!document.querySelector('[data-f=negL]')"],
  ['tolgo articolo da CSV', "window.confirm=()=>true;[...document.querySelectorAll('[data-az^=togliArticolo]')].find(b=>/Sciarpa/.test(b.dataset.ok)).click()", "!document.querySelector('[data-az^=togliArticolo][data-ok*=Sciarpa]')"],
  ['consegna', "__chi('mario');location.hash='#/account/pacchi';setTimeout(()=>" + clicca('[data-az^=consegnato]') + ',450)', testo('Consegnato') + '&&' + testo('JD0123456789') + '&&' + testo('5,00')],
  ['ordine consegnato', vai('account/ordini'), testo('Consegnato')],
  ['negozio', "location.hash='#/negozio'", "document.querySelectorAll('.pc').length===1&&" + testo('12,50') + "&&!/segreto/.test(document.body.innerHTML)"],
  ['prodotto', clicca('.pc'), "!!document.querySelector('[data-f=neg]')"],
  ['ordine dal negozio', inv('neg') + ';setTimeout(()=>' + clicca('[data-ord]') + ',250)', "location.hash==='#/account/ordini'&&!!document.querySelector('[data-bon]')&&" + testo('12,50')],
  ['preferito', "location.hash='#/negozio';setTimeout(()=>{" + clicca('.pc') + ";setTimeout(()=>" + clicca('[data-pre]') + ",150)},250)", testo('Nei preferiti')],
  ['preferiti', vai('account/preferiti'), testo('Cappello di lana')],
  ['cronologia', vai('account/cronologia'), testo('Cappello di lana') + '&&' + testo('Taobao')],
  ['ricarica', vai('account/portafoglio', metti({ im: '50' }) + inv('ricarica')), testo('Ricarica in attesa') + '&&' + testo('IE06 SUMU')],
  ['agente coupon', "__chi('capo');" + vai('gestione', clicca('[data-gt=coupon]') + ';' + metti({ co: 'ciao5', va: '5' }) + inv('ncoupon')), testo('CIAO5')],
  ['agente accredita', clicca('[data-gt=pagamenti]') + ';' + clicca('[data-az^=ricaricaArrivata]'), "!document.querySelector('[data-az^=ricaricaArrivata]')"],
  ['agente impostazioni', clicca('[data-gt=imp]') + ';' + metti({ ma: 'Via Prova 1', deposito: '90', unboxing: '3', affiliati: '5' }) + "const n=document.querySelectorAll('[data-lin]')[1];n.querySelector('[name=paesi]').value='FR, DE';Object.entries({base:18,kg:1,passo:1,eur:8,tempi:'12 giorni'}).forEach(([k,v])=>n.querySelector('[name='+k+']').value=v);const r=document.querySelector('[data-ser]');r.querySelector('[name=nome]').value='Rinforzo';r.querySelector('[name=prezzo]').value='2.5';" + inv('imp'), "document.querySelector('[name=ma]').value==='Via Prova 1'&&document.querySelectorAll('[data-lin]').length===3&&document.querySelectorAll('[data-ser]').length===3"],
  ['stima per la Francia', vai('stima', metti({ p: 'FR', g: '1500' }) + inv('stima')), testo('26,00') + '&&' + testo('DHL tracciata')],
  ['coupon', "__chi('mario');" + vai('account/coupon'), testo('CIAO5') + '&&' + testo('5,00')],
  ['paga dal portafoglio', vai('account/ordini', clicca('[data-sal]')), testo('Pagato, lo stiamo comprando')],
  ['portafoglio', vai('account/portafoglio'), testo('37,50') + '&&' + testo('Ricarica RC')],
  ['punti', vai('account/punti'), testo('Trasforma i punti')],
  ['punto del giorno', vai('account', clicca('[data-gio]')), testo('Punto di oggi preso') + '&&' + testo('Livello')],
  ['transazioni', vai('account/transazioni'), testo('Differenza') + '&&' + testo('bonifico')],
  ['prelievo', vai('account/portafoglio', "document.querySelector('#v details').open=true;" + metti({ im: '10', nt: 'Mario Rossi', ib: 'IT60X0542811101000000123456' }).replaceAll('#v [name=', '#v [data-f=preleva] [name=') + inv('preleva')), testo('27,50')],
  ['assistenza', vai('account/assistenza', metti({ t: 'Quando arriva?' }) + inv('scrivi')), testo('Quando arriva?')],
  ['unboxing', vai('account/unboxing', metti({ t: 'https://example.com/video' }) + inv('unboxing')), testo('Lo stiamo guardando')],
  ['profilo', vai('account/profilo', metti({ nome: 'Mario' }) + inv('profilo')), "!!document.querySelector('[data-cpw]')"],
  ['agente risponde', "__chi('capo');" + vai('gestione', clicca('[data-gt=chat]') + ';' + metti({ t: 'Domani.' }) + inv('rispondi')), "/Domani\\./.test(document.getElementById('v').textContent)&&!/Da leggere/.test(document.getElementById('v').textContent)"],
  ['agente prelievo', clicca('[data-gt=resi]') + ';' + clicca('[data-az^=prelievo]'), "!document.querySelector('[data-az^=prelievo]')"],
  ['agente unboxing', clicca('[data-gt=unb]') + ';' + clicca('[data-az^=valutaUnboxing]'), testo('Nessun unboxing da controllare')],
  ['cliente legge la risposta', "__chi('mario');" + vai('account/assistenza'), testo('Domani.')],
  ['prova pacco', vai('account/prova'), testo('Nessuna prova in corso')],
  ['magazzino vuoto', vai('account/magazzino'), "document.querySelectorAll('.str li').length===5"],
  ['inoltro attivo', vai('inoltro'), testo('Via Prova 1') + '&&' + testo('LF-MARIO')],
  ['pacco inoltrato', metti({ tr: 'SF1234567', nome: 'Felpa grigia', va: '30', ok: true }) + inv('inoltro'), "location.hash==='#/account/ordini'&&" + testo('Felpa grigia')],
  ['affiliati miei', vai('affiliati'), testo('Iscritti dal tuo link')],
  ['esci', "__chi(null)", "!document.querySelector('.am')"],
  ['inoltro', "location.hash='#/inoltro'", testo('Ti serve un account')],
  ['guida', "location.hash='#/guida'", "document.querySelectorAll('.gd li').length===7"],
  ['aiuto', "location.hash='#/aiuto/vietati'", "document.querySelector('#q-vietati').open"],
  ['affiliati', "location.hash='#/affiliati'", testo('Accedi')],
  ['richiesta dopo l\'accesso', "__chi('mario');" + vai('richiesta', metti({ nome: 'Giacca di lana verde', ok: true }) + inv('richiesta')), testo('Lo stiamo cercando')],
  ['agente trova il prodotto', "__chi('capo');" + vai('gestione', "(async()=>{document.querySelector('[data-gt=prezzi]').click();const c=document.createElement('canvas');c.width=c.height=60;c.getContext('2d').fillRect(0,0,60,60);const b=await new Promise(r=>c.toBlob(r));const d=new DataTransfer();d.items.add(new File([b],'a.png',{type:'image/png'}));const f=document.querySelector('#v [data-f=prezzo]');f.ph.files=d.files;f.nome.value='Giacca lana verde bosco';f.li.value='https://item.taobao.com/9';f.me.value='40';f.ok.checked=true;f.requestSubmit()})()"), testo('Nessuna richiesta da valutare')],
  ['cliente vede la proposta', "__chi('mario');" + vai('account/ordini', clicca('[data-os=pagare]')), testo('Ecco cosa abbiamo trovato') + "&&!!document.querySelector('[data-qc^=proposta] img')&&" + testo('40,00')],
  ['privacy', "location.hash='#/regole/privacy'", testo('Alex Conti') + '&&' + testo('DHL')],
  ['cookie', "location.hash='#/regole/cookie'", testo('Solo quello che serve')],
  ['termini', "location.hash='#/regole/termini'", testo('72 ore')],
  ['recesso', "location.hash='#/regole/recesso'", testo('14 giorni')],
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; // es. ONLY=stream.html
const want = f => !ONLY || ONLY.includes(f);
for (const width of [390, 1280].filter(w => !process.env.WIDTH || w === +process.env.WIDTH)) { // WIDTH=390 per una sola larghezza
  if (want('prima.html')) for (const theme of ['light', 'dark']) await run('prima.html', INDEX, { width, theme });
  if (want('index.html')) { agenteMod = await import('../../cloudflare-worker/src/handlers/agente.js'); agDb = (await import('../../cloudflare-worker/test/mockdb.mjs')).mockDb(); for (const k in agKv) delete agKv[k]; }
  if (want('index.html')) await run('index.html', AGENTE, { width, theme: 'light' });
  for (const f of ['subscriptions.html', 'stream.html']) if (want(f)) await run(f, [['pagina', null, null]], { width, theme: 'light' });
}

// localStorage rotto (JSON a meta', tipi sbagliati): prima un solo parse
// fallito fermava tutto lo script e la home restava vuota.
if (want('prima.html')) await run('prima.html', [
  ['localStorage rotto', null, "document.querySelectorAll('#home-prods .pcard').length>0"],
  ['carrello con localStorage rotto', "showPg('cart')", "document.querySelector('#pg-cart.on')!==null"],
], { width: 390, theme: 'light', cart: '[{"id":', extra: { lf_wishlist: '{rotto', lf_rv: '"stringa"' } });

// I link di prima della nuova home devono arrivare ancora al posto giusto.
if (want('index.html') && (!process.env.WIDTH || process.env.WIDTH === '390')) {
  const p = await browser.newPage(); await p.route('**/*', (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.abort()));
  for (const [da, a] of [['/?p=abc', '/prima.html?p=abc'], ['/?payment_intent=pi_1&redirect_status=succeeded', '/prima.html'], ['/?paypal=return&token=X', '/prima.html'], ['/#/profilo', '/prima.html'], ['/?go=cart', '/prima.html'], ['/?go=shop', '/#/negozio'], ['/agente.html#/guida', '/#/guida'], ['/agente.html?ref=abcdefghij12', '/?ref='], ['/?utm_source=pwa', '/?utm_source=pwa'], ['/prima.html?info=privacy', '/prima.html']]) {
    await p.goto('about:blank'); await p.goto(BASE + da, { waitUntil: 'load' }).catch(() => {}); await p.waitForTimeout(500);
    const u = p.url().slice(BASE.length); if (u.startsWith(a)) console.log('✓ link ' + da); else { failures.push(da); console.log(`✗ link ${da} → ${u}, atteso ${a}`); }
  }
  if (!(await p.evaluate(() => document.getElementById('info-modal').classList.contains('open')))) { failures.push('info'); console.log('✗ la Privacy non si apre dal link'); }
}

await browser.close(); server.close();
if (failures.length) { console.log(`\n${failures.length} viste con problemi (screenshot in tests/smoke/out/)`); process.exit(1); }
console.log('\nTutte le viste ok.');
