import { getCricketSectors, createDart } from './dart.js';
import { getCheckoutSuggestion } from './checkout.js';
import { getActiveX01EffectiveScore, getThreeDartAverage } from './engine.js';

// Standaard dartbord-volgorde met de klok mee vanaf 20
const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

function adjacentSector(sector, offset) {
  if (sector === 25) return BOARD_ORDER[Math.abs(offset) % BOARD_ORDER.length];
  const idx = BOARD_ORDER.indexOf(sector);
  if (idx === -1) return sector;
  const nextIdx = (idx + offset + BOARD_ORDER.length) % BOARD_ORDER.length;
  return BOARD_ORDER[nextIdx];
}

function parseLabelToTarget(label) {
  if (label === 'Mis') return { sector: 0, multiplier: 1 };
  if (label === 'Bull') return { sector: 25, multiplier: 1 };
  if (label === 'DBull') return { sector: 25, multiplier: 2 };
  if (label.startsWith('T')) return { sector: Number(label.slice(1)), multiplier: 3 };
  if (label.startsWith('D')) return { sector: Number(label.slice(1)), multiplier: 2 };
  return { sector: Number(label), multiplier: 1 };
}

function chooseAimTarget(state) {
  const player = state.players[state.activePlayerIndex];

  if (state.mode !== 'cricket') {
    const remaining = getActiveX01EffectiveScore(state);
    const dartsLeft = 3 - state.currentTurn.darts.length;
    const checkout = getCheckoutSuggestion(remaining, dartsLeft, state.doubleOut);
    if (checkout && checkout.length > 0) {
      return parseLabelToTarget(checkout[0]);
    }
    if (remaining > 60) return { sector: 20, multiplier: 3 };
    if (remaining > 40 && !state.doubleOut) return { sector: remaining - 20 > 0 ? 20 : remaining, multiplier: 1 };
    return { sector: 20, multiplier: 1 };
  }

  // Cricket: eerst hoogste nog niet gesloten getal, anders scoren op open getal van tegenstander
  const myMarks = player.cricket.marks;
  const sectors = getCricketSectors(state);
  const openMine = sectors.filter((s) => myMarks[s] < 3);
  if (openMine.length > 0) {
    const sector = openMine[0];
    return { sector, multiplier: sector === 25 ? 2 : 3 };
  }

  const scorable = sectors.filter((s) =>
    state.players.some((p, idx) => idx !== state.activePlayerIndex && p.cricket.marks[s] < 3)
  );
  const sector = scorable[0] ?? 20;
  return { sector, multiplier: sector === 25 ? 2 : 3 };
}

// Kalibratie: gemeten met 300 gesimuleerde potjes per stap (bot tegen bot).
// skill -> werkelijk gegooid 3-pijlsgemiddelde (501) en MPR (Cricket).
export const BOT_CALIBRATION = [
  { skill: -0.4, avg: 11.4, mpr: 1.16 },
  { skill: -0.3, avg: 16.2, mpr: 1.24 },
  { skill: -0.2, avg: 26.4, mpr: 1.36 },
  { skill: -0.1, avg: 34.2, mpr: 1.74 },
  { skill: 0, avg: 42.5, mpr: 2.04 },
  { skill: 0.1, avg: 50.2, mpr: 2.39 },
  { skill: 0.2, avg: 56.5, mpr: 2.75 },
  { skill: 0.3, avg: 64.9, mpr: 3.1 },
  { skill: 0.4, avg: 72.6, mpr: 3.44 },
  { skill: 0.5, avg: 79.1, mpr: 3.81 },
  { skill: 0.6, avg: 85.8, mpr: 4.13 },
  { skill: 0.7, avg: 91.6, mpr: 4.47 },
  { skill: 0.8, avg: 98.2, mpr: 4.79 },
  { skill: 0.9, avg: 102.2, mpr: 5.15 },
  { skill: 1, avg: 109.6, mpr: 5.31 },
];

function interpolate(table, key, value) {
  const rows = [...table].sort((a, b) => a[key] - b[key]);
  if (value <= rows[0][key]) return rows[0].skill;
  if (value >= rows[rows.length - 1][key]) return rows[rows.length - 1].skill;
  for (let i = 1; i < rows.length; i++) {
    if (value <= rows[i][key]) {
      const lo = rows[i - 1];
      const hi = rows[i];
      const t = (value - lo[key]) / (hi[key] - lo[key] || 1);
      return lo.skill + t * (hi.skill - lo.skill);
    }
  }
  return rows[rows.length - 1].skill;
}

// Adaptief: de bot mikt op het niveau van de menselijke spelers, nooit op de stand.
// Hij kijkt dus naar hoe goed je gooit (je gemiddelde/MPR), niet naar wie er voor staat.
// Zo voelt het spannend, maar je wint of verliest eerlijk.
const PRIOR_TURNS = 1.5; // zo zwaar telt je eerdere niveau mee aan het begin van een potje (in beurten)
const DEFAULT_PRIOR = { avg: 40, mpr: 1.5 };

/** Het niveau waarop een adaptieve bot nu speelt (3-pijlsgemiddelde of MPR). */
export function getAdaptiveTarget(state) {
  const cricket = state.mode === 'cricket';
  const humans = state.players.filter((p) => !p.isBot);
  if (!humans.length) return cricket ? DEFAULT_PRIOR.mpr : DEFAULT_PRIOR.avg;
  const levels = humans.map((p) => {
    const darts = cricket ? p.cricket.dartsThrown : p.x01.dartsThrown;
    const turns = darts / 3;
    const live = getThreeDartAverage(p, state.mode);
    const known = cricket ? p.priorMpr : p.priorAvg;
    const prior = known || (cricket ? DEFAULT_PRIOR.mpr : DEFAULT_PRIOR.avg);
    // Onbekende speler: eerdere aanname telt maar kort mee, zodat de bot snel bijtrekt
    const weight = known ? PRIOR_TURNS : 0.5;
    return (prior * weight + live * turns) / (weight + turns);
  });
  return levels.reduce((a, b) => a + b, 0) / levels.length;
}

/** Vaardigheid van de bot: adaptief, uit MPR (Cricket) of uit het richtgemiddelde (x01). */
export function getBotSkill(player, state = null) {
  if (player.botAdaptive && state) {
    const cricket = state.mode === 'cricket';
    const target = getAdaptiveTarget(state);
    let skill = interpolate(BOT_CALIBRATION, cricket ? 'mpr' : 'avg', target);
    // Bijsturen op het verschil in gooiniveau tussen bot en mens (niet op de stand):
    // gooit de bot beter dan jij, dan wordt hij iets minder scherp, en andersom.
    const botDarts = cricket ? player.cricket.dartsThrown : player.x01.dartsThrown;
    if (botDarts >= 6) {
      const own = getThreeDartAverage(player, state.mode);
      const diff = (target - own) / (cricket ? 1 : 10); // 1 MPR of 10 punten verschil
      skill += Math.max(-0.35, Math.min(0.35, diff * 0.12));
    }
    return skill;
  }
  if (Number.isFinite(player.botSkill)) return player.botSkill;
  if (Number(player.botMpr) > 0) return interpolate(BOT_CALIBRATION, 'mpr', Number(player.botMpr));
  return interpolate(BOT_CALIBRATION, 'avg', Number(player.botAverage) || 50);
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}

/**
 * Simuleert één pijl voor de DartBot met realistische spreiding rond het doel.
 */
export function pickBotDart(state, rng = Math.random) {
  const player = state.players[state.activePlayerIndex];
  const skill = getBotSkill(player, state);
  const target = chooseAimTarget(state);
  const roll = rng();

  if (target.sector === 25) {
    const exactProb = clamp01(0.14 + skill * 0.42);
    const singleProb = exactProb + clamp01(0.28 + skill * 0.2);
    if (roll < exactProb) return createDart(25, target.multiplier);
    if (roll < singleProb) return createDart(25, 1);
    const stray = BOARD_ORDER[Math.floor(rng() * BOARD_ORDER.length)];
    return createDart(stray, 1);
  }

  if (target.multiplier === 3) {
    const tripleProb = clamp01(0.08 + skill * 0.38);
    const singleSameProb = tripleProb + clamp01(0.48 + skill * 0.15);
    const neighborProb = singleSameProb + 0.25;
    if (roll < tripleProb) return createDart(target.sector, 3);
    if (roll < singleSameProb) return createDart(target.sector, 1);
    if (roll < neighborProb) {
      const side = rng() < 0.5 ? -1 : 1;
      const strayMult = rng() < 0.12 ? 3 : 1;
      return createDart(adjacentSector(target.sector, side), strayMult);
    }
    return createDart(0, 1);
  }

  if (target.multiplier === 2) {
    const doubleProb = clamp01(0.14 + skill * 0.44);
    const singleSameProb = doubleProb + 0.34;
    const neighborProb = singleSameProb + 0.18;
    if (roll < doubleProb) return createDart(target.sector, 2);
    if (roll < singleSameProb) return createDart(target.sector, 1);
    if (roll < neighborProb) {
      const side = rng() < 0.5 ? -1 : 1;
      return createDart(adjacentSector(target.sector, side), 1);
    }
    return createDart(0, 1);
  }

  // Single doel
  const singleProb = clamp01(0.52 + skill * 0.34);
  const neighborProb = singleProb + 0.30;
  if (roll < singleProb) return createDart(target.sector, 1);
  if (roll < neighborProb) {
    const side = rng() < 0.5 ? -1 : 1;
    return createDart(adjacentSector(target.sector, side), 1);
  }
  return createDart(0, 1);
}
