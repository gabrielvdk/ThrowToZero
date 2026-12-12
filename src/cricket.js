import { CRICKET_SECTORS } from './dart.js';

/**
 * Zuivere spelregels voor standaard Cricket (20, 19, 18, 17, 16, 15 en Bull).
 */

export function createCricketPlayerState(sectors = CRICKET_SECTORS) {
  const marks = {};
  for (const s of sectors) marks[s] = 0;
  return {
    marks,
    score: 0,
    dartsThrown: 0,
    totalMarks: 0,
    turns: [],
  };
}

export function allCricketClosed(marks) {
  // De getallen van dit potje zijn de sleutels van marks (met of zonder Bull)
  return Object.keys(marks).every((s) => (marks[s] ?? 0) >= 3);
}

/**
 * Past één pijl toe op een kloon van alle spelers en geeft terug of de actieve speler wint.
 */
export function applyCricketDart(players, activeIndex, dart) {
  const active = players[activeIndex];
  const cricketState = active.cricket;
  cricketState.dartsThrown += 1;

  if (!(dart.sector in cricketState.marks)) {
    return { marksAdded: 0, pointsAdded: 0, won: false };
  }

  const hits = dart.multiplier;
  const prevMarks = cricketState.marks[dart.sector];
  const needed = Math.max(0, 3 - prevMarks);
  const appliedToClose = Math.min(hits, needed);
  const overflow = hits - appliedToClose;

  cricketState.marks[dart.sector] = prevMarks + appliedToClose;

  let pointsAdded = 0;
  let effectiveMarks = appliedToClose;

  if (overflow > 0 && players.length > 1) {
    const anyOpponentOpen = players.some(
      (p, idx) => idx !== activeIndex && p.cricket.marks[dart.sector] < 3
    );
    if (anyOpponentOpen) {
      pointsAdded = overflow * dart.sector;
      cricketState.score += pointsAdded;
      effectiveMarks += overflow;
    }
  }

  cricketState.totalMarks += effectiveMarks;

  const closedAll = allCricketClosed(cricketState.marks);
  const highestScore = players.every(
    (p, idx) => idx === activeIndex || cricketState.score >= p.cricket.score
  );
  const won = closedAll && highestScore;

  return { marksAdded: effectiveMarks, pointsAdded, won };
}
