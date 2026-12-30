import { CRICKET_SECTORS } from './dart.js';
import { createDart } from './dart.js';
import { applyX01Dart, commitX01Turn, createX01PlayerState } from './x01.js';
import { applyCricketDart, createCricketPlayerState } from './cricket.js';
import { pickBotDart } from './bot.js';
import { getCheckoutSuggestion } from './checkout.js';

const X01_START = { '101': 101, '301': 301, '501': 501 };

function cloneCore(state) {
  const { undoStack, ...rest } = state;
  return structuredClone(rest);
}

function emptyTurn() {
  return { darts: [], busted: false, won: false, turnPoints: 0 };
}

export function createMatch({ mode = '501', doubleOut = true, cricketBull = true, bestOf = 1, starterIndex = 0, players = [] }) {
  if (!['101', '301', '501', 'cricket'].includes(mode)) {
    throw new Error(`Onbekend speltype: ${mode}`);
  }
  if (!players.length || players.length > 4) {
    throw new Error('Kies 1 tot 4 spelers');
  }

  const startScore = X01_START[mode] ?? 0;
  const starter = players[starterIndex] ? starterIndex : 0;

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    startedAt: new Date().toISOString(),
    mode,
    doubleOut: mode === 'cricket' ? false : Boolean(doubleOut),
    cricketBull: mode === 'cricket' ? cricketBull !== false : true,
    round: 1,
    leg: 1,
    legsToWin: players.length > 1 ? Math.ceil((Number(bestOf) || 1) / 2) : 1,
    legStarterIndex: starter,
    activePlayerIndex: starter,
    finished: false, // de leg is uit; zie isMatchOver voor de hele wedstrijd
    winnerIndex: null,
    currentTurn: emptyTurn(),
    players: players.map((p, idx) => ({
      id: p.id || `p-${idx + 1}`,
      name: (p.name || `Speler ${idx + 1}`).trim(),
      isBot: Boolean(p.isBot),
      legs: 0,
      botAverage: Number(p.botAverage) || 50,
      ...(Number.isFinite(p.botSkill) ? { botSkill: p.botSkill } : {}),
      ...(Number(p.botMpr) > 0 ? { botMpr: Number(p.botMpr) } : {}),
      ...(p.botAdaptive ? { botAdaptive: true } : {}),
      ...(Number(p.priorAvg) > 0 ? { priorAvg: Number(p.priorAvg) } : {}),
      ...(Number(p.priorMpr) > 0 ? { priorMpr: Number(p.priorMpr) } : {}),
      x01: mode === 'cricket' ? null : createX01PlayerState(startScore),
      cricket: mode === 'cricket'
        ? createCricketPlayerState(cricketBull === false ? CRICKET_SECTORS.filter((s) => s !== 25) : CRICKET_SECTORS)
        : null,
    })),
    undoStack: [],
  };
}

function finishLeg(state) {
  state.finished = true;
  state.winnerIndex = state.activePlayerIndex;
  state.players[state.activePlayerIndex].legs += 1;
}

/** Is de hele wedstrijd beslist (en niet alleen deze leg)? */
export function isMatchOver(state) {
  if (!state.finished || state.winnerIndex === null) return false;
  return state.players[state.winnerIndex].legs >= state.legsToWin;
}

/**
 * Wie begint de volgende wedstrijd? De verliezer: minste legs, dan het verst van de winst af.
 * Bij gelijke stand de eerste na de winnaar.
 */
export function getRematchStarter(state) {
  if (!isMatchOver(state)) return 0;
  const count = state.players.length;
  const behind = (p) => (p.x01 ? p.x01.score : -p.cricket.score);
  let loser = state.winnerIndex;
  for (let i = 1; i < count; i++) {
    const idx = (state.winnerIndex + i) % count;
    const p = state.players[idx];
    const worst = state.players[loser];
    if (loser === state.winnerIndex || p.legs < worst.legs || (p.legs === worst.legs && behind(p) > behind(worst))) {
      loser = idx;
    }
  }
  return loser;
}

/**
 * Start de volgende leg: de stand gaat terug naar het begin en de volgende speler begint.
 * Pijlen, punten en hoogste beurt tellen door, zodat gemiddelden over de hele wedstrijd gaan.
 */
export function nextLeg(state) {
  if (!state.finished || isMatchOver(state)) return state;
  const next = cloneCore(state);
  next.undoStack = [...state.undoStack, cloneCore(state)];
  next.leg += 1;
  next.round = 1;
  next.legStarterIndex = (state.legStarterIndex + 1) % state.players.length;
  next.activePlayerIndex = next.legStarterIndex;
  next.finished = false;
  next.winnerIndex = null;
  next.currentTurn = emptyTurn();
  for (const p of next.players) {
    if (p.x01) {
      p.x01.score = X01_START[next.mode];
      p.x01.turns = [];
    } else {
      p.cricket.score = 0;
      p.cricket.turns = [];
      for (const s of Object.keys(p.cricket.marks)) p.cricket.marks[s] = 0;
    }
  }
  return next;
}

export function getActiveX01EffectiveScore(state) {
  if (state.mode === 'cricket') return 0;
  const player = state.players[state.activePlayerIndex];
  if (state.currentTurn.busted) return player.x01.score;
  const pts = state.currentTurn.darts.reduce((sum, d) => sum + d.points, 0);
  return player.x01.score - pts;
}

export function getThreeDartAverage(player, mode, currentTurn = null, isActive = false) {
  if (mode === 'cricket') {
    const darts = player.cricket.dartsThrown;
    const marks = player.cricket.totalMarks;
    return darts > 0 ? (marks / darts) * 3 : 0;
  }
  const extraDarts = isActive && currentTurn ? currentTurn.darts.length : 0;
  const extraPts = isActive && currentTurn && !currentTurn.busted ? currentTurn.turnPoints : 0;
  const darts = player.x01.dartsThrown + extraDarts;
  const pts = player.x01.totalPoints + extraPts;
  return darts > 0 ? (pts / darts) * 3 : 0;
}

/**
 * Registreert één gegooide pijl voor de actieve speler.
 * Stopt bij maximaal 3 pijlen, bust of winst.
 */
export function throwDart(state, sector, multiplier = 1) {
  if (state.finished) return state;
  if (state.currentTurn.busted || state.currentTurn.darts.length >= 3) {
    return state;
  }

  const dart = createDart(sector, multiplier);
  const snapshot = cloneCore(state);
  const next = cloneCore(state);
  next.undoStack = [...state.undoStack, snapshot];

  const activePlayer = next.players[next.activePlayerIndex];

  if (next.mode !== 'cricket') {
    const res = applyX01Dart(activePlayer.x01.score, next.currentTurn.darts, dart, next.doubleOut);
    next.currentTurn = {
      darts: res.turnDarts,
      busted: res.busted,
      won: res.won,
      turnPoints: res.turnPoints,
    };

    if (res.won) {
      commitX01Turn(activePlayer.x01, next.currentTurn);
      finishLeg(next);
    }
    return next;
  }

  // Cricket: markeringen direct zichtbaar in de beurt
  const res = applyCricketDart(next.players, next.activePlayerIndex, dart);
  next.currentTurn.darts.push(dart);
  next.currentTurn.turnPoints += res.pointsAdded;

  if (res.won) {
    next.currentTurn.won = true;
    activePlayer.cricket.turns.push({
      darts: next.currentTurn.darts,
      points: next.currentTurn.turnPoints,
      won: true,
    });
    finishLeg(next);
  }
  return next;
}

// Totalen die je met drie pijlen niet kunt gooien
const IMPOSSIBLE_TURN_TOTALS = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);

export function isPossibleTurnTotal(total) {
  return Number.isInteger(total) && total >= 0 && total <= 180 && !IMPOSSIBLE_TURN_TOTALS.has(total);
}

/**
 * Kan de actieve speler met dit beurttotaal uitgooien (in maximaal 3 pijlen)?
 */
export function canFinishWithTotal(state, total) {
  if (state.mode === 'cricket') return false;
  const player = state.players[state.activePlayerIndex];
  return total === player.x01.score && getCheckoutSuggestion(total, 3, state.doubleOut) !== null;
}

/**
 * Registreert een hele x01-beurt in één keer als totaal (zoals op een scorebord).
 * dartsUsed telt mee voor het gemiddelde; bij uitgooien kies je met de hoeveelste pijl.
 * Een te hoog totaal, 1 over (Double Out) of een onmogelijke uitgooi is een bust.
 */
export function throwTurnTotal(state, total, dartsUsed = 3) {
  if (state.finished || state.mode === 'cricket') return state;
  if (state.currentTurn.darts.length > 0) return state;
  if (!isPossibleTurnTotal(total)) return state;

  const snapshot = cloneCore(state);
  const next = cloneCore(state);
  next.undoStack = [...state.undoStack, snapshot];

  const player = next.players[next.activePlayerIndex];
  const rest = player.x01.score - total;
  const finishes = rest === 0 && getCheckoutSuggestion(total, dartsUsed, next.doubleOut) !== null;
  const busted = rest < 0 || (rest === 0 && !finishes) || (next.doubleOut && rest === 1);
  const count = finishes ? Math.min(3, Math.max(1, dartsUsed)) : 3;

  const darts = Array.from({ length: count }, (_, i) => ({
    sector: null,
    multiplier: 1,
    points: i === 0 ? total : 0,
    isDouble: finishes && i === count - 1,
    label: i === 0 ? String(total) : '',
    isTotal: true,
  }));

  next.currentTurn = {
    darts,
    busted,
    won: finishes,
    turnPoints: busted ? 0 : total,
    isTotal: true,
  };

  if (finishes) {
    commitX01Turn(player.x01, next.currentTurn);
    finishLeg(next);
  }
  return next;
}

/**
 * Rondt de lopende beurt af en geeft de beurt door aan de volgende speler.
 * Vereist ten minste 1 pijl (of een busted beurt) zodat dubbel tikken niemand overslaat.
 */
export function nextTurn(state) {
  if (state.finished) return state;
  if (state.currentTurn.darts.length === 0) return state;

  const snapshot = cloneCore(state);
  const next = cloneCore(state);
  next.undoStack = [...state.undoStack, snapshot];

  const activePlayer = next.players[next.activePlayerIndex];
  if (next.mode !== 'cricket') {
    commitX01Turn(activePlayer.x01, next.currentTurn);
  } else {
    activePlayer.cricket.turns.push({
      darts: next.currentTurn.darts,
      points: next.currentTurn.turnPoints,
      won: false,
    });
  }

  const nextIdx = (next.activePlayerIndex + 1) % next.players.length;
  if (nextIdx === next.legStarterIndex) {
    next.round += 1;
  }
  next.activePlayerIndex = nextIdx;
  next.currentTurn = emptyTurn();
  return next;
}

/**
 * Stapt onbeperkt één handeling terug (pijl of beurtwissel).
 */
export function undo(state) {
  if (!state.undoStack.length) return state;
  const previous = state.undoStack[state.undoStack.length - 1];
  return {
    ...structuredClone(previous),
    undoStack: state.undoStack.slice(0, -1),
  };
}

/**
 * Laat de actieve DartBot maximaal 3 pijlen gooien (zonder de beurt door te geven).
 */
export function playBotTurn(state, rng = Math.random) {
  let current = state;
  const active = current.players[current.activePlayerIndex];
  if (!active?.isBot || current.finished) return current;

  while (
    !current.finished &&
    !current.currentTurn.busted &&
    current.currentTurn.darts.length < 3
  ) {
    current = playBotDart(current, rng);
  }
  return current;
}

/** Laat de actieve DartBot precies één pijl gooien (voor het pijl-voor-pijl tempo). */
export function playBotDart(state, rng = Math.random) {
  const active = state.players[state.activePlayerIndex];
  if (!active?.isBot || state.finished || state.currentTurn.busted || state.currentTurn.darts.length >= 3) return state;
  const dart = pickBotDart(state, rng);
  return throwDart(state, dart.sector, dart.multiplier);
}

/**
 * Speelt alle botbeurten en geeft de beurt meteen door, tot er weer een mens aan de beurt is
 * (of de bot het potje heeft gewonnen).
 */
export function playBotsUntilHuman(state, rng = Math.random) {
  let current = state;
  if (current.players.every((p) => p.isBot)) return current;
  while (!current.finished && current.players[current.activePlayerIndex].isBot) {
    current = nextTurn(playBotTurn(current, rng));
  }
  return current;
}

/**
 * Stapt één handeling van een mens terug: een botbeurt gaat in zijn geheel mee terug,
 * zodat je nooit midden in de beurt van de bot belandt. Bij een gewonnen leg stopt hij.
 */
export function undoToHuman(state) {
  let current = undo(state);
  while (!current.finished && current.undoStack.length && current.players[current.activePlayerIndex].isBot) {
    current = undo(current);
  }
  return current;
}

/** De laatste beurt van de bot, als die direct voor de huidige speler gooide; anders null. */
export function getPreviousBotTurn(state) {
  if (state.finished) return null;
  const count = state.players.length;
  const player = state.players[(state.activePlayerIndex - 1 + count) % count];
  if (!player.isBot) return null;
  const turn = (player.x01 || player.cricket).turns.at(-1);
  return turn ? { player, turn } : null;
}
