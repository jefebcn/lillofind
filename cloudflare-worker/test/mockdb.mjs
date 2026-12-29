// Firestore finto in memoria: lo usano agente.test.mjs e lo smoke test del sito.
export function mockDb() {
  const D = {}; const g = (c, id) => (D[c] || {})[id]; const cp = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);
  const snap = (c, id) => { const d = cp(g(c, id)); return { exists: !!d, id, data: () => d }; };
  return { D,
    async getDoc(c, id) { return snap(c, id); }, async getMany(c, ids) { return ids.map((i) => snap(c, i)); },
    async setDoc(c, id, o) { (D[c] = D[c] || {})[id] = cp(o); return id; },
    async updateDoc(c, id, o) { if (!g(c, id)) throw new Error('manca'); Object.assign(D[c][id], cp(o)); return true; },
    async deleteDoc(c, id) { if (D[c]) delete D[c][id]; return true; },
    async runQuery(c, o = {}) { return Object.entries(D[c] || {}).map(([id, d]) => ({ id, ...cp(d) })).filter((d) => (o.where || []).every(([f, , v]) => d[f] === v)); },
    async commitUpdates(w) { for (const x of w) { if (!g(x.collection, x.id)) throw new Error('manca'); Object.assign(D[x.collection][x.id], cp(x.fields)); } return w.length; },
    async createAtomic(l) { for (const d of l) if (d.mustNotExist && g(d.collection, d.id)) { const e = new Error('esiste'); e.code = 'already-exists'; throw e; } for (const d of l) (D[d.collection] = D[d.collection] || {})[d.id] = cp(d.fields); return true; },
    async increment(c, id, f, by) { const o = (D[c] = D[c] || {})[id] = g(c, id) || {}; o[f] = (o[f] || 0) + by; return true; } };
}
