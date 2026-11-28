/* Lógica de cuentas de Bote. Todo en céntimos (enteros) para no tener errores de redondeo. */

/* Reparte `total` céntimos según `weights` ({id: peso}). Los céntimos sobrantes
   van a quien tiene mayor parte decimal y se devuelven en `extra` para mostrarlos. */
function distribute(total, weights) {
  const ids = Object.keys(weights).filter(id => weights[id] > 0);
  const W = ids.reduce((s, id) => s + weights[id], 0);
  const shares = {};
  if (!W) return { shares, extra: [] };
  const raw = ids.map(id => ({ id, exact: total * weights[id] / W }));
  raw.forEach(r => { shares[r.id] = Math.floor(r.exact); });
  let left = total - ids.reduce((s, id) => s + shares[id], 0);
  const extra = [];
  raw.sort((a, b) => (b.exact % 1) - (a.exact % 1));
  for (let i = 0; left > 0; i = (i + 1) % raw.length, left--) {
    shares[raw[i].id]++;
    extra.push(raw[i].id);
  }
  return { shares, extra };
}

/* Cuánto debe cada persona de un gasto, en céntimos de la moneda principal. */
function splitExpense(e) {
  const rate = e.rate || 1;
  const total = Math.round(e.amount * rate);
  const owed = {};
  const extra = [];
  const add = r => {
    for (const id in r.shares) owed[id] = (owed[id] || 0) + r.shares[id];
    extra.push(...r.extra);
  };
  const ones = list => Object.fromEntries(list.map(id => [id, 1]));
  if (e.mode === 'partes') add(distribute(total, e.shares));
  else if (e.mode === 'importes') add(distribute(total, e.amounts));
  else {
    let base = total;
    for (const l of e.lines || []) {
      const c = Math.round(l.amount * rate);
      base -= c;
      add(distribute(c, ones(l.among)));
    }
    add(distribute(base, ones(e.among)));
  }
  return { total, owed, extra };
}

/* Saldo de cada persona: positivo = le deben; negativo = debe. */
function balances(trip) {
  const b = Object.fromEntries(trip.people.map(p => [p.id, 0]));
  for (const e of trip.expenses) {
    if (e.deleted) continue;
    const s = splitExpense(e);
    b[e.payer] = (b[e.payer] || 0) + s.total;
    for (const id in s.owed) b[id] = (b[id] || 0) - s.owed[id];
  }
  for (const p of trip.payments) {
    b[p.from] = (b[p.from] || 0) + p.amount;
    b[p.to] = (b[p.to] || 0) - p.amount;
  }
  return b;
}

/* Lista corta de pagos "quién paga a quién": empareja siempre al que más debe con al que más le deben. */
function settle(bal) {
  const debt = Object.entries(bal).filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v }));
  const cred = Object.entries(bal).filter(([, v]) => v > 0).map(([id, v]) => ({ id, v }));
  const out = [];
  while (debt.length && cred.length) {
    debt.sort((a, b) => b.v - a.v);
    cred.sort((a, b) => b.v - a.v);
    const d = debt[0], c = cred[0], amount = Math.min(d.v, c.v);
    out.push({ from: d.id, to: c.id, amount });
    d.v -= amount; c.v -= amount;
    if (!d.v) debt.shift();
    if (!c.v) cred.shift();
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { distribute, splitExpense, balances, settle };
