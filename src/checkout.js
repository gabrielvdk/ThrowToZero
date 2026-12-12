import { createDart } from './dart.js';

/**
 * Vooraf berekende, optimale uitgooiroutes voor 1, 2 en 3 pijlen.
 * Ondersteunt zowel Double Out (standaard) als Straight Out.
 */

const PREFERRED_DOUBLES = [20, 16, 18, 12, 10, 8, 14, 6, 4, 2, 25, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1];
const PREFERRED_SETUPS = [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 25];

function buildAllDarts() {
  const list = [];
  for (const s of PREFERRED_SETUPS) {
    if (s === 25) {
      list.push(createDart(25, 2));
      list.push(createDart(25, 1));
    } else {
      list.push(createDart(s, 3));
      list.push(createDart(s, 2));
      list.push(createDart(s, 1));
    }
  }
  return list;
}

const ALL_DARTS = buildAllDarts();

function doubleFinishPriority(dart) {
  if (!dart.isDouble) return -1;
  const idx = PREFERRED_DOUBLES.indexOf(dart.sector);
  return idx === -1 ? 0 : PREFERRED_DOUBLES.length - idx;
}

/*
 * Double Out: een route scoort op de dubbel waarop je eindigt én op hoe goed de opzetpijlen zijn.
 * Zo krijg je de routes van een gewone uitgooitabel: 90 = T18 D18, 35 = 3 D16, 141 = T20 T19 D12.
 */
const DOUBLE_QUALITY = { 20: 100, 16: 96, 18: 92, 12: 90, 10: 88, 8: 86, 14: 82, 6: 78, 4: 74, 2: 70, 25: 52 };

function doubleQuality(dart) {
  return DOUBLE_QUALITY[dart.sector] ?? 60; // oneven dubbels
}

function setupQuality(dart) {
  if (dart.sector === 25) return dart.multiplier === 2 ? 10 : 30;
  if (dart.multiplier === 2) return 20;
  if (dart.multiplier === 1) return 70;
  return dart.sector >= 15 ? 100 - (20 - dart.sector) * 4 : 60;
}

function doubleOutRank(setups, finisher) {
  return doubleQuality(finisher) * 2 + setups.reduce((sum, d) => sum + setupQuality(d), 0);
}

function setupPriority(dart) {
  const multScore = dart.multiplier === 3 ? 300 : dart.multiplier === 1 ? 200 : 100;
  const idx = PREFERRED_SETUPS.indexOf(dart.sector);
  return multScore + (idx === -1 ? 0 : PREFERRED_SETUPS.length - idx);
}

function buildRoutes(doubleOut) {
  const finishers = doubleOut ? ALL_DARTS.filter((d) => d.isDouble) : ALL_DARTS;
  const best1 = new Map();
  const best2 = new Map();
  const best3 = new Map();

  // 1 pijl
  for (const d1 of finishers) {
    const score = d1.points;
    const rank = (doubleOut ? doubleFinishPriority(d1) : setupPriority(d1));
    const cur = best1.get(score);
    if (!cur || rank > cur.rank) {
      best1.set(score, { darts: [d1.label], rank });
    }
  }

  // 2 pijlen
  for (const d1 of ALL_DARTS) {
    for (const d2 of finishers) {
      const score = d1.points + d2.points;
      if (best1.has(score)) continue;
      const rank = doubleOut ? doubleOutRank([d1], d2) : setupPriority(d2) * 1000 + setupPriority(d1);
      const cur = best2.get(score);
      if (!cur || rank > cur.rank) {
        best2.set(score, { darts: [d1.label, d2.label], rank });
      }
    }
  }

  // 3 pijlen
  for (const d1 of ALL_DARTS) {
    for (const d2 of ALL_DARTS) {
      for (const d3 of finishers) {
        const score = d1.points + d2.points + d3.points;
        if (best1.has(score) || best2.has(score)) continue;
        const rank = doubleOut
          ? doubleOutRank([d1, d2], d3) * 1000 + setupQuality(d1) // bij gelijke stand: de beste pijl eerst
          : setupPriority(d3) * 1_000_000 + setupPriority(d1) * 1000 + setupPriority(d2);
        const cur = best3.get(score);
        if (!cur || rank > cur.rank) {
          best3.set(score, { darts: [d1.label, d2.label, d3.label], rank });
        }
      }
    }
  }

  return { best1, best2, best3 };
}

const DOUBLE_OUT_ROUTES = buildRoutes(true);
const STRAIGHT_OUT_ROUTES = buildRoutes(false);

/**
 * Geeft de aanbevolen uitgooiroute (array van labels) of null als uitgooien niet kan
 * binnen het resterende aantal pijlen.
 */
export function getCheckoutSuggestion(remaining, dartsLeft = 3, doubleOut = true) {
  if (remaining <= 0 || dartsLeft <= 0) return null;
  if (doubleOut && remaining === 1) return null;
  const maxPossible = dartsLeft * 60;
  if (remaining > maxPossible) return null;

  const table = doubleOut ? DOUBLE_OUT_ROUTES : STRAIGHT_OUT_ROUTES;
  const r1 = table.best1.get(remaining);
  if (r1) return r1.darts;
  if (dartsLeft >= 2) {
    const r2 = table.best2.get(remaining);
    if (r2) return r2.darts;
  }
  if (dartsLeft >= 3) {
    const r3 = table.best3.get(remaining);
    if (r3) return r3.darts;
  }
  return null;
}
