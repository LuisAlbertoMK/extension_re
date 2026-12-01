// content/darts.js — deterministic darts board helper (no clicking, no state).
(() => {
  'use strict';

  const pool = () => {
    const p = [0, 1];
    for (let i = 0; i < 4; i++) p.push(2, 3);
    for (let i = 0; i < 7; i++) p.push(4);
    for (let i = 0; i < 8; i++) p.push(5);
    return p;
  };

  function layout(seed) {
    const p = pool(), out = [];
    let s = seed >>> 0;
    while (p.length) {
      s = (Math.imul(s, 16807) >>> 0) % 2147483647;
      out.push(p.splice(Math.floor(s / 2147483647 * p.length), 1)[0]);
    }
    return out;
  }

  const rarity = (s) => (s < 2 ? 'rare' : s < 4 ? 'uncommon' : 'common');

  // One balloon per slot is enough: repeating a slot only repeats the item and never
  // advances the extra reward (the server checks one hit per slot).
  function plan(seed, week, shot, gotExtra) {
    const lay = layout(seed), taken = shot || [];
    const covered = new Set(taken.map((i) => lay[i]));
    const picks = [];
    for (let slot = 0; slot < 6; slot++) {
      const idx = lay.map((s, i) => [s, i]).filter(([s]) => s === slot).map(([, i]) => i);
      const free = idx.find((i) => !taken.includes(i));
      const balloon = free === undefined ? idx[0] : free;
      picks.push({ slot, item: week.items[slot], rarity: rarity(slot), balloon,
        row: Math.floor(balloon / 5) + 1, col: (balloon % 5) + 1, done: free === undefined });
    }
    return { seed, weekId: week.id ?? null, picks, extraItem: week.extraItem,
      extraReady: covered.size === 6 && !gotExtra, shot: taken };
  }

  // Weeks without `startTs` carry a `startDate` (YYYY-MM-DD, local time); the client
  // parses it exactly like this, and picking the wrong week shows the wrong prizes.
  function weekFor(weeks, now) {
    const ts = (w) => {
      if (w.startTs) return w.startTs;
      const p = String(w.startDate || '').split('-').map(Number);
      return p.length === 3 ? Math.floor(new Date(p[0], p[1] - 1, p[2]).getTime() / 1000) : 0;
    };
    let cur = null;
    for (const w of weeks || []) if (ts(w) > 0 && ts(w) <= now) cur = w;
    return cur;
  }

  async function info() {
    const r = await fetch('/client/api/darts', { credentials: 'include' });
    if (!r.ok) throw new Error('darts api ' + r.status);
    const d = await r.json(), now = Math.floor(Date.now() / 1000);
    const week = weekFor(d.weeks, now);
    if (!week) throw new Error('no darts week yet');
    return plan(d.darts.dartsRandomSeed, week, d.darts.dartsBalloonsShot || [], d.darts.dartsGotExtra === 1);
  }

  chrome.runtime.onMessage.addListener((m, s, send) => {
    if (m.type !== 'DARTS_INFO') return;
    info().then((r) => send(r)).catch((e) => send({ error: String((e && e.message) || e) }));
    return true;
  });

  window.__SRDarts = { layout, plan, rarity, weekFor };
})();
