// Legge l'elenco articoli di un negozio Shopify o WooCommerce dalle pagine
// pubbliche che quei sistemi offrono già (nessuna chiave, nessun costo).
// Solo lettura: niente entra nel Negozio finché l'agente non sceglie.
const PER_PAGINA = { shopify: 250, woo: 100 };
const TAGLIA = /^(taglia|taglie|size|sizes|gr[oö](ß|ss)e|taille|talla|numero|misura)\b/i, COLORE = /^(colou?r|colore|colori|farbe|couleur)/i;
const pulito = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(+n, 0x10ffff))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&[a-z]+;/g, ' ');

async function json(u) {
  try {
    const r = await fetch(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const t = await r.text();
    return t.length > 15e6 ? null : JSON.parse(t);
  } catch (_) { return null; }
}
const opzioni = (l, re, val) => { const o = (Array.isArray(l) ? l : []).find((x) => re.test(x && x.name)); return o ? val(o).map(String).filter(Boolean).slice(0, 20) : []; };

function daShopify(p, sito) {
  const v = (p.variants || []).filter((x) => x.available !== false);
  if (!v.length) return null;
  return { id: p.id, nome: p.title, venditore: p.vendor, tipo: p.product_type, prezzo: Math.max(...v.map((x) => +x.price || 0)), peso: Math.max(...v.map((x) => +x.grams || 0)),
    taglie: opzioni(p.options, TAGLIA, (o) => { const k = 'option' + o.position; return [...new Set(v.map((x) => x[k]))]; }), colori: opzioni(p.options, COLORE, (o) => o.values || []),
    foto: ((p.images || [])[0] || {}).src, link: sito.origin + '/products/' + p.handle };
}
function daWoo(p) {
  if (p.is_in_stock === false) return null;
  const c = p.prices || {}, termini = (o) => (o.terms || []).map((t) => pulito(t.name));
  return { id: p.id, nome: pulito(p.name), venditore: pulito(((p.brands || [])[0] || {}).name), tipo: pulito((p.categories || []).map((x) => x.name).join(' ')), prezzo: (+((c.price_range || {}).max_amount || c.price) || 0) / 10 ** (c.currency_minor_unit ?? 2), peso: 0,
    taglie: opzioni(p.attributes, TAGLIA, termini), colori: opzioni(p.attributes, COLORE, termini), foto: ((p.images || [])[0] || {}).src, link: p.permalink };
}

// → { valuta, articoli, altro } oppure null se il negozio non si legge
export async function leggiSito(sito, pagina) {
  const coll = (sito.pathname.match(/\/collections\/[\w%-]+/) || [''])[0];
  const s = await json(`${sito.origin}${coll}/products.json?limit=${PER_PAGINA.shopify}&page=${pagina}`);
  if (s && Array.isArray(s.products)) {
    const cart = await json(sito.origin + '/cart.js');
    return { valuta: (cart && cart.currency) || '', articoli: s.products.map((p) => daShopify(p, sito)).filter(Boolean), altro: s.products.length === PER_PAGINA.shopify };
  }
  const w = await json(`${sito.origin}/wp-json/wc/store/v1/products?per_page=${PER_PAGINA.woo}&page=${pagina}`);
  if (Array.isArray(w)) return { valuta: ((w[0] || {}).prices || {}).currency_code || '', articoli: w.map(daWoo).filter(Boolean), altro: w.length === PER_PAGINA.woo };
  return null;
}
