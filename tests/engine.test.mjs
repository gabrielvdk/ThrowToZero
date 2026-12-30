import test from 'node:test';
import assert from 'node:assert/strict';

import { createDart } from '../src/dart.js';
import { getCheckoutSuggestion } from '../src/checkout.js';
import {
  createMatch,
  getActiveX01EffectiveScore,
  getThreeDartAverage,
  isMatchOver,
  nextLeg,
  nextTurn,
  getPreviousBotTurn,
  getRematchStarter,
  playBotTurn,
  playBotDart,
  playBotsUntilHuman,
  throwDart,
  throwTurnTotal,
  isPossibleTurnTotal,
  canFinishWithTotal,
  undo,
  undoToHuman,
} from '../src/engine.js';
import {
  createEmptyStats,
  loadStore,
  recordCompletedMatch,
  renameSavedPlayer,
  saveStore,
  upsertSavedPlayer,
} from '../src/storage.js';

test('dart creatie en validatie', () => {
  assert.equal(createDart(20, 3).points, 60);
  assert.equal(createDart(20, 3).label, 'T20');
  assert.equal(createDart(25, 1).label, 'Bull');
  assert.equal(createDart(25, 2).points, 50);
  assert.equal(createDart(25, 2).isDouble, true);
  assert.equal(createDart(0, 3).points, 0);
  assert.equal(createDart(0, 3).label, 'Mis');
  assert.throws(() => createDart(25, 3));
  assert.throws(() => createDart(21, 1));
});

test('checkout suggesties voor Double Out en Straight Out', () => {
  assert.deepEqual(getCheckoutSuggestion(170, 3, true), ['T20', 'T20', 'DBull']);
  assert.deepEqual(getCheckoutSuggestion(40, 1, true), ['D20']);
  assert.deepEqual(getCheckoutSuggestion(50, 1, true), ['DBull']);
  assert.equal(getCheckoutSuggestion(169, 3, true), null);
  assert.equal(getCheckoutSuggestion(1, 3, true), null);
  assert.equal(getCheckoutSuggestion(60, 1, true), null);
  assert.deepEqual(getCheckoutSuggestion(60, 1, false), ['T20']);
  assert.deepEqual(getCheckoutSuggestion(180, 3, false), ['T20', 'T20', 'T20']);
  // Routes zoals op een gewone uitgooitabel
  assert.deepEqual(getCheckoutSuggestion(35, 3, true), ['3', 'D16']);
  assert.deepEqual(getCheckoutSuggestion(90, 3, true), ['T18', 'D18']);
  assert.deepEqual(getCheckoutSuggestion(141, 3, true), ['T20', 'T19', 'D12']);
});

test('x01 telt per pijl af, stapt niet automatisch door, en vereist bevestiging met Volgende', () => {
  let state = createMatch({
    mode: '101',
    doubleOut: true,
    players: [{ name: 'Alice' }, { name: 'Bob' }],
  });

  // 0 pijlen: Volgende doet niets
  assert.equal(nextTurn(state), state);

  state = throwDart(state, 20, 3); // 60 -> 41 over
  assert.equal(getActiveX01EffectiveScore(state), 41);
  state = throwDart(state, 9, 1);  // 9 -> 32 over
  state = throwDart(state, 16, 1); // 16 -> 16 over (geen dubbel)

  // Nog steeds speler 0 aan de beurt tot Volgende!
  assert.equal(state.activePlayerIndex, 0);
  assert.equal(state.currentTurn.darts.length, 3);

  // 4e pijl wordt genegeerd
  const afterFourth = throwDart(state, 20, 1);
  assert.equal(afterFourth.currentTurn.darts.length, 3);

  state = nextTurn(state);
  assert.equal(state.activePlayerIndex, 1);
  assert.equal(state.players[0].x01.score, 16);
  assert.equal(state.players[0].x01.highestTurn, 85);
});

test('x01 bust-regels en Double Out overwinning via DBull', () => {
  let state = createMatch({
    mode: '101',
    doubleOut: true,
    players: [{ name: 'Alice' }, { name: 'Bob' }],
  });

  // 101 - 51 (T17) = 50, dan Single 50? Kan niet, dus Single 25 -> 25, dan T20 -> BUST
  state = throwDart(state, 17, 3);
  state = throwDart(state, 20, 3); // 51 + 60 = 111 > 101 -> BUST
  assert.equal(state.currentTurn.busted, true);
  assert.equal(getActiveX01EffectiveScore(state), 101);

  // Ongedaan maken herstelt voor de bust-pijl
  state = undo(state);
  assert.equal(state.currentTurn.busted, false);
  assert.equal(getActiveX01EffectiveScore(state), 50);

  // Double Bull = 50 -> Winst op Double Out!
  state = throwDart(state, 25, 2);
  assert.equal(state.finished, true);
  assert.equal(state.winnerIndex, 0);
  assert.equal(state.players[0].x01.highestCheckout, 101);

  // Zelfs na winst kan je nog terugstappen met undo
  const undoneWin = undo(state);
  assert.equal(undoneWin.finished, false);
  assert.equal(undoneWin.winnerIndex, null);
});

test('x01 Straight Out wint ook op single/triple en 1 over is geldig', () => {
  let state = createMatch({
    mode: '101',
    doubleOut: false,
    players: [{ name: 'Solo' }],
  });

  state = throwDart(state, 20, 3); // 41 over
  state = throwDart(state, 20, 2); // 1 over (geldig in Straight Out)
  assert.equal(state.currentTurn.busted, false);
  assert.equal(getActiveX01EffectiveScore(state), 1);

  state = throwDart(state, 1, 1); // 0 -> Winst!
  assert.equal(state.finished, true);
  assert.equal(state.winnerIndex, 0);
});

test('onbeperkt undo gaat over beurten heen terug', () => {
  let state = createMatch({
    mode: '301',
    doubleOut: true,
    players: [{ name: 'A' }, { name: 'B' }],
  });

  state = throwDart(state, 20, 3);
  state = throwDart(state, 20, 1);
  state = nextTurn(state);
  state = throwDart(state, 19, 3);

  assert.equal(state.activePlayerIndex, 1);
  assert.equal(state.players[0].x01.score, 221);

  // 4x undo brengt ons terug naar het allereerste begin
  state = undo(state); // haalt T19 van B weg
  state = undo(state); // terug naar speler A met 2 pijlen
  assert.equal(state.activePlayerIndex, 0);
  assert.equal(state.currentTurn.darts.length, 2);
  state = undo(state); // haalt 20 weg
  state = undo(state); // haalt T20 weg
  assert.equal(state.currentTurn.darts.length, 0);
  assert.equal(state.players[0].x01.score, 301);
});

test('Cricket markeringen, overflow-punten en winstvoorwaarde', () => {
  let state = createMatch({
    mode: 'cricket',
    players: [{ name: 'A' }, { name: 'B' }],
  });

  // A gooit T20 (sluit 20) + T20 (60 punten want B is open!) + D20 (40 punten)
  state = throwDart(state, 20, 3);
  assert.equal(state.players[0].cricket.marks[20], 3);
  assert.equal(state.players[0].cricket.score, 0);

  state = throwDart(state, 20, 3);
  assert.equal(state.players[0].cricket.score, 60);

  state = throwDart(state, 20, 2);
  assert.equal(state.players[0].cricket.score, 100);

  state = nextTurn(state);
  // B sluit 20 ook en probeert daarna nog 20 te scoren -> mag niet, want A is al dicht
  state = throwDart(state, 20, 3);
  state = throwDart(state, 20, 3);
  assert.equal(state.players[1].cricket.score, 0);

  // B sluit 19, 18, 17, 16, 15 en Bull -> staat echter achter in punten (0 vs 100), dus wint nog NIET
  state = nextTurn(state);
  state = nextTurn(throwDart(state, 0, 1)); // A mist
  state = throwDart(state, 19, 3);
  state = throwDart(state, 18, 3);
  state = throwDart(state, 17, 3);
  state = nextTurn(state);
  state = nextTurn(throwDart(state, 0, 1));
  state = throwDart(state, 16, 3);
  state = throwDart(state, 15, 3);
  state = throwDart(state, 25, 2);
  state = nextTurn(state);
  state = nextTurn(throwDart(state, 0, 1));
  state = throwDart(state, 25, 1); // Bull nu dicht, alle 7 dicht maar score 0 < 100
  assert.equal(state.finished, false);

  // B scoort op 19 (A is open): 6 x 19 = 114 -> score 114 >= 100 -> WINT!
  state = throwDart(state, 19, 3);
  state = throwDart(state, 19, 3);
  assert.equal(state.finished, true);
  assert.equal(state.winnerIndex, 1);
  assert.equal(state.players[1].cricket.score, 114);
});

test('DartBot gooit maximaal 3 pijlen zonder beurt automatisch te wisselen', () => {
  let state = createMatch({
    mode: '501',
    doubleOut: true,
    players: [
      { name: 'Jij', isBot: false },
      { name: 'Bot', isBot: true, botAverage: 60 },
    ],
  });
  state = throwDart(state, 20, 1);
  state = nextTurn(state);
  assert.equal(state.activePlayerIndex, 1);

  state = playBotTurn(state, () => 0.25);
  assert.equal(state.activePlayerIndex, 1);
  assert.equal(state.currentTurn.darts.length, 3);

  state = nextTurn(state);
  assert.equal(state.activePlayerIndex, 0);
});

test('storage slaat spelersstatistieken en historie op en negeert botprofielen', () => {
  const mem = new Map();
  const fakeStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  };

  let store = loadStore(fakeStorage);
  const res = upsertSavedPlayer(store, 'Gabriel');
  store = res.store;

  let match = createMatch({
    mode: '101',
    doubleOut: true,
    players: [
      { id: res.player.id, name: 'Gabriel', isBot: false },
      { name: 'DartBot', isBot: true, botAverage: 50 },
    ],
  });
  match = throwDart(match, 20, 3); // 60 -> 41
  match = throwDart(match, 9, 1);  // 9 -> 32
  match = throwDart(match, 16, 2); // D16 -> Winst!

  store = recordCompletedMatch(store, match);
  saveStore(store, fakeStorage);

  const reloaded = loadStore(fakeStorage);
  const gabriel = reloaded.players.find((p) => p.name === 'Gabriel');
  assert.equal(gabriel.stats.gamesPlayed, 1);
  assert.equal(gabriel.stats.gamesWon, 1);
  assert.equal(gabriel.stats.highestCheckout, 101);
  assert.equal(reloaded.players.some((p) => p.name === 'DartBot'), false);
  assert.equal(reloaded.history.length, 1);
  assert.equal(reloaded.history[0].winnerName, 'Gabriel');
});

test('geen standaard Speler 1 meer; een ongebruikte oude Speler 1 wordt opgeruimd', () => {
  const mem = new Map();
  const fakeStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(loadStore(fakeStorage).players.length, 0);

  mem.set('throw-to-zero:v1', JSON.stringify({
    players: [
      { id: 'player-1', name: 'Speler 1', stats: { gamesPlayed: 0 } },
      { id: 'p-2', name: 'Anna', stats: { gamesPlayed: 3 } },
    ],
  }));
  assert.deepEqual(loadStore(fakeStorage).players.map((p) => p.name), ['Anna']);

  mem.set('throw-to-zero:v1', JSON.stringify({
    players: [{ id: 'player-1', name: 'Speler 1', stats: { gamesPlayed: 2 } }],
  }));
  assert.equal(loadStore(fakeStorage).players.length, 1, 'met gespeelde potjes blijft hij bestaan');
});

test('speler hernoemen houdt statistieken en weigert dubbele namen', () => {
  let store = loadStore({ getItem: () => null, setItem: () => {} });
  const a = upsertSavedPlayer(store, 'Anna'); store = a.store;
  const t = upsertSavedPlayer(store, 'Tom'); store = t.store;
  store.players[0].stats.gamesPlayed = 4;

  const ok = renameSavedPlayer(store, a.player.id, '  Annemiek ');
  assert.equal(ok.error, null);
  const renamed = ok.store.players.find((p) => p.id === a.player.id);
  assert.equal(renamed.name, 'Annemiek');
  assert.equal(renamed.stats.gamesPlayed, 4);

  assert.equal(renameSavedPlayer(ok.store, a.player.id, 'tom').error, 'exists');
  assert.equal(renameSavedPlayer(ok.store, a.player.id, '   ').error, 'empty');
});

test('beurttotaal: score, bust, onmogelijk totaal en uitgooien met gekozen pijl', () => {
  let state = createMatch({ mode: '101', doubleOut: true, players: [{ name: 'A' }, { name: 'B' }] });

  assert.equal(isPossibleTurnTotal(179), false);
  assert.equal(isPossibleTurnTotal(180), true);
  assert.equal(throwTurnTotal(state, 179), state, 'onmogelijk totaal doet niets');

  state = throwTurnTotal(state, 60);
  assert.equal(getActiveX01EffectiveScore(state), 41);
  assert.equal(state.currentTurn.darts.length, 3);
  state = nextTurn(state);
  assert.equal(state.players[0].x01.score, 41);
  assert.equal(state.players[0].x01.dartsThrown, 3);

  state = throwTurnTotal(state, 100); // B: 101 -> 1 is bust bij Double Out
  assert.equal(state.currentTurn.busted, true);
  state = nextTurn(state);
  assert.equal(state.players[1].x01.score, 101);

  assert.equal(canFinishWithTotal(state, 41), true);
  state = throwTurnTotal(state, 41, 2);
  assert.equal(state.finished, true);
  assert.equal(state.winnerIndex, 0);
  assert.equal(state.players[0].x01.dartsThrown, 5);
  assert.equal(state.players[0].x01.highestCheckout, 41);

  // 41 kan niet met één pijl: dan is het geen geldige uitgooi
  let s2 = createMatch({ mode: '101', doubleOut: true, players: [{ name: 'A' }] });
  s2 = nextTurn(throwTurnTotal(s2, 60));
  s2 = throwTurnTotal(s2, 41, 1);
  assert.equal(s2.finished, false);
  assert.equal(s2.currentTurn.busted, true);
});

test('Cricket zonder Bull: 20 t/m 15 sluiten wint, Bull telt niet', async () => {
  let s = createMatch({ mode: 'cricket', cricketBull: false, players: [{ name: 'A' }, { name: 'B' }] });
  assert.equal(s.cricketBull, false);
  assert.equal(25 in s.players[0].cricket.marks, false);
  const miss = (st) => nextTurn(throwDart(throwDart(throwDart(st, 0), 0), 0));
  s = throwDart(s, 25, 2);
  assert.equal(s.players[0].cricket.totalMarks, 0);
  s = miss(nextTurn(throwDart(throwDart(s, 20, 3), 19, 3))); // A: Bull, T20, T19 — B mist
  s = miss(nextTurn(throwDart(throwDart(throwDart(s, 18, 3), 17, 3), 16, 3)));
  s = throwDart(s, 15, 3);
  assert.equal(s.finished, true);
  assert.equal(s.winnerIndex, 0);
});

test('DartBot: MPR-instelling en adaptief niveau volgen de kalibratie', async () => {
  const { getBotSkill, getAdaptiveTarget } = await import('../src/bot.js');
  const weak = getBotSkill({ botMpr: 1.0 });
  const strong = getBotSkill({ botMpr: 4.0 });
  assert.ok(strong > weak, 'hogere MPR = sterkere bot');

  // Adaptief kijkt naar het niveau van de mens, niet naar de stand
  let s = createMatch({ mode: '501', players: [{ name: 'Mens', priorAvg: 60 }, { name: 'Bot', isBot: true, botAdaptive: true }] });
  assert.equal(Math.round(getAdaptiveTarget(s)), 60);
  for (let i = 0; i < 4; i++) { // mens gooit 4 beurten van 26
    s = throwDart(s, 20, 1); s = throwDart(s, 5, 1); s = throwDart(s, 1, 1);
    s = nextTurn(s); s = nextTurn(playBotTurn(s, () => 0.5));
  }
  const t = getAdaptiveTarget(s);
  assert.ok(t < 50 && t > 35, `niveau zakt richting 26 (nu ${t.toFixed(1)})`);
});

test('DartBot geeft de beurt meteen door en gaat bij ongedaan maken in zijn geheel terug', () => {
  for (const mode of ['501', 'cricket']) {
    let s = createMatch({ mode, players: [{ name: 'Mens' }, { name: 'Bot', isBot: true }] });
    assert.equal(getPreviousBotTurn(s), null);
    s = throwDart(throwDart(throwDart(s, 20), 20), 20);
    const before = s;
    s = playBotsUntilHuman(nextTurn(s));
    assert.equal(s.activePlayerIndex, 0);
    assert.equal(s.round, 2);
    assert.equal(s.currentTurn.darts.length, 0);
    assert.equal(getPreviousBotTurn(s).turn.darts.length, 3);
    s = undoToHuman(s);
    assert.deepEqual(s, before);
  }
});

test('Wint de DartBot, dan stopt het potje en kan de mens zijn beurt terughalen', () => {
  let s = createMatch({ mode: '101', doubleOut: false, players: [{ name: 'Mens' }, { name: 'Bot', isBot: true }] });
  s.players[1].x01.score = 1;
  s = throwDart(s, 20);
  const before = s;
  for (let i = 0; i < 500 && !s.finished; i++) s = playBotsUntilHuman(nextTurn(before));
  assert.equal(s.finished, true);
  assert.equal(s.winnerIndex, 1);
  assert.deepEqual(undoToHuman(s), before);
});

test('Eén tik is de standaardinvoer; oude standaard wordt eenmalig omgezet', () => {
  const load = (preferences) => loadStore({ getItem: () => JSON.stringify({ preferences }) }).preferences.inputMode;
  assert.equal(loadStore({ getItem: () => null }).preferences.inputMode, 'rows');
  assert.equal(load({ inputMode: 'pad' }), 'rows');
  assert.equal(load({ inputMode: 'board' }), 'board');
  assert.equal(load({ inputMode: 'pad', inputModeVersion: 2 }), 'pad');
});

test('DartBot pijl voor pijl: één pijl per stap en nooit meer dan drie', () => {
  let s = createMatch({ mode: '501', players: [{ name: 'Mens' }, { name: 'Bot', isBot: true }] });
  assert.equal(playBotDart(s), s, 'doet niets als de mens aan de beurt is');
  s = nextTurn(throwDart(s, 20));
  for (const n of [1, 2, 3, 3]) {
    s = playBotDart(s);
    assert.equal(s.currentTurn.darts.length, n);
  }
  assert.equal(s.activePlayerIndex, 1);
});

const winLeg = (s) => throwDart(throwDart(s, 20, 3), s.players[s.activePlayerIndex].x01.score - 60, 1);
const fewLegs = (bestOf) => {
  // Stand op 80, zodat elke leg in twee pijlen te winnen is
  const s = createMatch({ mode: '101', doubleOut: false, bestOf, players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
  s.players.forEach((p) => { p.x01.score = 80; });
  return s;
};
const set80 = (s) => { s.players.forEach((p) => { p.x01.score = 80; }); return s; };

test('Legs: best of 3 eindigt bij 2 gewonnen legs, beginner wisselt en statistieken tellen één wedstrijd', () => {
  let s = winLeg(fewLegs(3));
  assert.equal(s.finished, true);
  assert.equal(isMatchOver(s), false);
  assert.equal(recordCompletedMatch({ players: [], history: [] }, s).history.length, 0, 'losse leg wordt niet bewaard');

  const legOver = s;
  s = nextLeg(s);
  assert.deepEqual([s.leg, s.round, s.activePlayerIndex, s.finished], [2, 1, 1, false]);
  assert.deepEqual(s.players.map((p) => p.x01.score), [101, 101]);
  assert.equal(s.players[0].x01.turns.length, 0);
  assert.equal(s.players[0].x01.dartsThrown, 2, 'pijlen tellen door over legs');
  assert.deepEqual(undo(s), legOver);

  // Ronde telt pas op als de beginner van de leg weer aan de beurt is
  let r = nextTurn(throwDart(s, 1));
  assert.deepEqual([r.activePlayerIndex, r.round], [0, 1]);
  r = nextTurn(throwDart(r, 1));
  assert.deepEqual([r.activePlayerIndex, r.round], [1, 2]);

  s = nextLeg(winLeg(set80(s))); // B wint: 1-1, A begint
  assert.equal(s.activePlayerIndex, 0);
  s = winLeg(set80(s));
  assert.equal(isMatchOver(s), true);
  assert.deepEqual(s.players.map((p) => p.legs), [2, 1]);
  assert.equal(nextLeg(s), s);

  const store = recordCompletedMatch({ players: [], history: [] }, s);
  const a = store.players.find((p) => p.name === 'A').stats;
  assert.deepEqual([a.gamesPlayed, a.gamesWon, a.x01Darts, a.x01Points], [1, 1, 4, 160]);
  assert.deepEqual(store.history[0].players.map((p) => p.legs), [2, 1]);
});

test('Legs: solo speelt altijd één leg, Cricket begint elke leg opnieuw', () => {
  assert.equal(createMatch({ bestOf: 5, players: [{ name: 'A' }] }).legsToWin, 1);
  assert.equal(createMatch({ bestOf: 5, players: [{ name: 'A' }, { name: 'B' }] }).legsToWin, 3);
  let s = createMatch({ mode: 'cricket', cricketBull: false, bestOf: 3, players: [{ name: 'A' }, { name: 'B' }] });
  [[20, 19, 18], [17, 16, 15]].forEach((t, i) => {
    t.forEach((n) => { s = throwDart(s, n, 3); });
    if (i === 0) s = nextTurn(throwDart(nextTurn(s), 0));
  });
  assert.equal(s.finished, true);
  s = nextLeg(s);
  assert.ok(Object.values(s.players[0].cricket.marks).every((m) => m === 0));
  assert.equal(s.players[0].cricket.totalMarks, 18);
  assert.equal(s.players[0].cricket.turns.length, 0);
});

test('Legs: ongedaan maken na de openingsbeurt van de bot gaat terug naar de uitslag van de leg', () => {
  // 501, zodat de bot nooit in zijn eerste beurt kan uitgooien
  let s = createMatch({ mode: '501', doubleOut: false, bestOf: 3, players: [{ name: 'Mens' }, { name: 'Bot', isBot: true }] });
  s.players[0].x01.score = 80;
  const legOver = winLeg(s);
  s = playBotsUntilHuman(nextLeg(legOver));
  assert.equal(s.activePlayerIndex, 0);
  assert.equal(s.round, 1);
  assert.deepEqual(undoToHuman(s), legOver);
});

test('Nieuwe wedstrijd: de verliezer begint', () => {
  const make = (names, extra = {}) => createMatch({ mode: '101', doubleOut: false, players: names.map((name) => ({ name })), ...extra });
  let s = make(['A', 'B']);
  s.players[0].x01.score = 80;
  s = winLeg(s);
  assert.equal(getRematchStarter(s), 1);

  // B begint: ronde telt op als B weer aan de beurt is
  let r = make(['A', 'B'], { starterIndex: getRematchStarter(s) });
  assert.equal(r.activePlayerIndex, 1);
  r = nextTurn(throwDart(r, 1));
  assert.deepEqual([r.activePlayerIndex, r.round], [0, 1]);
  r = nextTurn(throwDart(r, 1));
  assert.deepEqual([r.activePlayerIndex, r.round], [1, 2]);

  // Meer spelers: minste legs, daarna de hoogste reststand, bij gelijk de eerste na de winnaar
  const three = (legs, scores) => {
    let m = make(['A', 'B', 'C'], { bestOf: 3 });
    m.players.forEach((p, i) => { p.legs = legs[i]; p.x01.score = scores[i]; });
    return getRematchStarter(winLeg(m));
  };
  assert.equal(three([1, 1, 0], [80, 90, 10]), 2);
  assert.equal(three([1, 0, 0], [80, 20, 60]), 2);
  assert.equal(three([1, 0, 0], [80, 60, 60]), 1);

  assert.equal(getRematchStarter(make(['A', 'B'])), 0, 'nog niet afgelopen');
  assert.equal(make(['A'], { starterIndex: 3 }).activePlayerIndex, 0, 'ongeldige beginner');
});
