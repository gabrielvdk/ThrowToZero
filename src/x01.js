/**
 * Zuivere spelregels voor 101, 301 en 501 (Straight In, keuze Double Out / Straight Out).
 */

export function createX01PlayerState(startingScore) {
  return {
    score: startingScore,
    dartsThrown: 0,
    totalPoints: 0,
    highestTurn: 0,
    highestCheckout: 0,
    turns: [],
  };
}

export function applyX01Dart(playerScore, turnDarts, dart, doubleOut) {
  if (turnDarts.length >= 3) {
    throw new Error('Maximaal 3 pijlen per beurt');
  }

  const nextDarts = [...turnDarts, dart];
  const turnTotal = nextDarts.reduce((sum, d) => sum + d.points, 0);
  const candidateScore = playerScore - turnTotal;

  const isBust =
    candidateScore < 0 ||
    (doubleOut && candidateScore === 1) ||
    (candidateScore === 0 && doubleOut && !dart.isDouble);

  if (isBust) {
    return {
      turnDarts: nextDarts,
      effectiveScore: playerScore,
      busted: true,
      won: false,
      turnPoints: 0,
    };
  }

  const won = candidateScore === 0;
  return {
    turnDarts: nextDarts,
    effectiveScore: candidateScore,
    busted: false,
    won,
    turnPoints: turnTotal,
  };
}

export function commitX01Turn(playerState, turn) {
  const pointsScored = turn.busted ? 0 : turn.turnPoints;
  const dartsCount = turn.darts.length;

  playerState.score = turn.busted ? playerState.score : playerState.score - pointsScored;
  playerState.dartsThrown += dartsCount;
  playerState.totalPoints += pointsScored;
  if (pointsScored > playerState.highestTurn) {
    playerState.highestTurn = pointsScored;
  }
  if (turn.won && pointsScored > playerState.highestCheckout) {
    playerState.highestCheckout = pointsScored;
  }
  playerState.turns.push({
    darts: turn.darts,
    points: pointsScored,
    busted: turn.busted,
    won: turn.won,
  });
}
