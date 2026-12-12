import { CRICKET_SECTORS, createDart } from './dart.js';
import { getCheckoutSuggestion } from './checkout.js';
import { getActiveX01EffectiveScore } from './engine.js';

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
  const openMine = CRICKET_SECTORS.filter((s) => myMarks[s] < 3);
  if (openMine.length > 0) {
    const sector = openMine[0];
    return { sector, multiplier: sector === 25 ? 2 : 3 };
  }

  const scorable = CRICKET_SECTORS.filter((s) =>
    state.players.some((p, idx) => idx !== state.activePlayerIndex && p.cricket.marks[s] < 3)
  );
  const sector = scorable[0] ?? 20;
  return { sector, multiplier: sector === 25 ? 2 : 3 };
}

/**
 * Simuleert één pijl voor de DartBot met realistische spreiding rond het doel.
 */
export function pickBotDart(state, rng = Math.random) {
  const player = state.players[state.activePlayerIndex];
  const avg = Math.min(95, Math.max(25, Number(player.botAverage) || 50));
  const skill = (avg - 25) / 70; // 0.0 (avg 25) .. 1.0 (avg 95)
  const target = chooseAimTarget(state);
  const roll = rng();

  if (target.sector === 25) {
    const exactProb = 0.14 + skill * 0.42;
    const singleProb = exactProb + (0.28 + skill * 0.2);
    if (roll < exactProb) return createDart(25, target.multiplier);
    if (roll < singleProb) return createDart(25, 1);
    const stray = BOARD_ORDER[Math.floor(rng() * BOARD_ORDER.length)];
    return createDart(stray, 1);
  }

  if (target.multiplier === 3) {
    const tripleProb = 0.08 + skill * 0.38;
    const singleSameProb = tripleProb + (0.48 + skill * 0.15);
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
    const doubleProb = 0.14 + skill * 0.44;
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
  const singleProb = 0.52 + skill * 0.34;
  const neighborProb = singleProb + 0.30;
  if (roll < singleProb) return createDart(target.sector, 1);
  if (roll < neighborProb) {
    const side = rng() < 0.5 ? -1 : 1;
    return createDart(adjacentSector(target.sector, side), 1);
  }
  return createDart(0, 1);
}
