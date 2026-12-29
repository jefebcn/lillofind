// Regole che l'agente cambia dal pannello (KV, niente letture Firestore):
// tariffe DHL per Paese, servizi per il pacco, deposito, premi. Le usano sia il
// server per i conti sia la pagina, tramite GET /agenteConfig.
import { SHIP_BASE_EUR, SHIP_BASE_KG, SHIP_STEP_KG, SHIP_STEP_EUR } from './shipping.js';

export const KV_CONFIG = 'agente:config';
export const LINEA_BASE = { paesi: ['IT'], base: SHIP_BASE_EUR, kg: SHIP_BASE_KG, passo: SHIP_STEP_KG, eur: SHIP_STEP_EUR, divisore: 6000, tempi: '10–15 giorni lavorativi' };
const DEF = { magazzino: '', deposito: 0, prova: 0, affiliati: 0, unboxing: 0, ricariche: true, servizi: [], linee: [LINEA_BASE] };
const r2 = (n) => Math.round(n * 100) / 100;

// Si spedisce sempre con DHL: per ogni Paese vale la prima tariffa che lo elenca.
export const tariffa = (c, paese) => c.linee.find((x) => x.paesi.includes(paese));
export async function config(env) {
  const v = env.CATALOG ? await env.CATALOG.get(KV_CONFIG, 'json').catch(() => null) : null, c = { ...DEF, ...(v || {}) };
  if (!Array.isArray(c.linee) || !c.linee.length) c.linee = [LINEA_BASE];
  return c;
}
// Si paga il più alto tra peso reale e volumetrico (cm³ / divisore, in kg).
export function pesoTassato(l, grammi, mis) {
  const m = Array.isArray(mis) && mis.length === 3 && mis.every((x) => x > 0) ? mis[0] * mis[1] * mis[2] / (l.divisore || 6000) * 1000 : 0;
  return Math.max(grammi, Math.round(m));
}
export function costoLinea(l, grammi, mis) {
  const kg = pesoTassato(l, grammi, mis) / 1000;
  return r2(l.base + (kg <= l.kg ? 0 : Math.ceil(Math.round((kg - l.kg) * 1000) / 1000 / l.passo) * l.eur));
}
