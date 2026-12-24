import { isMatchOver } from './engine.js';

/**
 * Lokale opslag voor spelersprofielen, statistieken, historie en voorkeuren.
 */

const STORAGE_KEY = 'throw-to-zero:v1';

const DEFAULT_STORE = {
  preferences: {
    theme: 'system', // 'system' | 'light' | 'dark'
    mode: '501',
    doubleOut: true,
    bestOf: 1, // 1 | 3 | 5 legs
    soundEnabled: false,
    inputMode: 'rows', // 'rows' | 'pad' | 'board' | 'total'
    inputModeVersion: 2, // 2 = Eén tik is de standaard
    inputAsked: false, // eenmalige vraag bij het eerste potje al beantwoord?
    botPace: 'instant', // 'instant' = direct de score | 'darts' = pijl voor pijl
    lastRoster: [], // ids van de spelers van het laatste potje
  },
  players: [],
  history: [],
};

export function createEmptyStats() {
  return {
    gamesPlayed: 0,
    gamesWon: 0,
    x01Darts: 0,
    x01Points: 0,
    highestTurn: 0,
    highestCheckout: 0,
    cricketDarts: 0,
    cricketMarks: 0,
  };
}

// Oude versies maakten automatisch een "Speler 1" aan; die ruimen we op zolang hij nooit gespeeld heeft.
function isUntouchedDefaultPlayer(p) {
  return p.id === 'player-1' && p.name === 'Speler 1' && !(p.stats?.gamesPlayed > 0);
}

function getDefaultBackend() {
  return typeof globalThis !== 'undefined' && globalThis.localStorage
    ? globalThis.localStorage
    : null;
}

// Klassiek was de oude standaard en werd altijd meebewaard, ook zonder bewuste keuze.
// Eenmalig overzetten naar Eén tik; andere keuzes blijven staan.
function migratePreferences(saved = {}) {
  if (saved.inputModeVersion >= 2) return saved;
  return { ...saved, inputModeVersion: 2, ...(saved.inputMode === 'pad' ? { inputMode: 'rows' } : {}) };
}

export function loadStore(backend = getDefaultBackend()) {
  try {
    const raw = backend?.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STORE);
    const parsed = JSON.parse(raw);
    return {
      preferences: { ...DEFAULT_STORE.preferences, ...migratePreferences(parsed.preferences || {}) },
      players: Array.isArray(parsed.players)
        ? parsed.players
            .filter((p) => !isUntouchedDefaultPlayer(p))
            .map((p) => ({
              id: p.id || `p-${p.name}`,
              name: String(p.name || 'Speler'),
              stats: { ...createEmptyStats(), ...(p.stats || {}) },
            }))
        : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

export function saveStore(store, backend = getDefaultBackend()) {
  try {
    backend?.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Negeer opslagquota-fouten stilzwijgend in private modus
  }
  return store;
}

export function upsertSavedPlayer(store, name) {
  const clean = name.trim();
  if (!clean) return { store, player: null };

  const existing = store.players.find(
    (p) => p.name.toLowerCase() === clean.toLowerCase()
  );
  if (existing) return { store, player: existing };

  const created = {
    id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: clean,
    stats: createEmptyStats(),
  };
  return {
    store: { ...store, players: [...store.players, created] },
    player: created,
  };
}

/**
 * Geeft een opgeslagen speler een nieuwe naam; statistieken gaan mee.
 * Geeft een foutcode terug als de naam leeg is of al door een andere speler gebruikt wordt.
 */
export function renameSavedPlayer(store, id, newName) {
  const clean = String(newName || '').trim();
  if (!clean) return { store, error: 'empty' };
  const clash = store.players.find(
    (p) => p.id !== id && p.name.toLowerCase() === clean.toLowerCase()
  );
  if (clash) return { store, error: 'exists' };
  if (!store.players.some((p) => p.id === id)) {
    return { store: { ...store, players: [...store.players, { id, name: clean, stats: createEmptyStats() }] }, error: null };
  }
  return {
    store: { ...store, players: store.players.map((p) => (p.id === id ? { ...p, name: clean } : p)) },
    error: null,
  };
}

/**
 * Werkt de statistieken per opgeslagen speler bij en voegt de uitslag aan de historie toe.
 */
export function recordCompletedMatch(store, match) {
  if (!isMatchOver(match)) return store;

  const updatedPlayers = store.players.map((p) => ({
    ...p,
    stats: { ...p.stats },
  }));

  const summaryPlayers = [];

  match.players.forEach((mp, idx) => {
    const won = idx === match.winnerIndex;
    const isX01 = match.mode !== 'cricket';
    const darts = isX01 ? mp.x01.dartsThrown : mp.cricket.dartsThrown;
    const points = isX01 ? mp.x01.totalPoints : mp.cricket.score;
    const avg = darts > 0
      ? ((isX01 ? mp.x01.totalPoints : mp.cricket.totalMarks) / darts) * 3
      : 0;

    summaryPlayers.push({
      name: mp.name,
      isBot: mp.isBot,
      won,
      legs: mp.legs,
      darts,
      score: isX01 ? mp.x01.score : mp.cricket.score,
      avg: Number(avg.toFixed(1)),
      highestTurn: isX01 ? mp.x01.highestTurn : 0,
      highestCheckout: isX01 ? mp.x01.highestCheckout : 0,
    });

    if (mp.isBot) return;

    let profile = updatedPlayers.find(
      (p) => p.id === mp.id || p.name.toLowerCase() === mp.name.toLowerCase()
    );
    if (!profile) {
      profile = {
        id: mp.id,
        name: mp.name,
        stats: createEmptyStats(),
      };
      updatedPlayers.push(profile);
    }

    profile.stats.gamesPlayed += 1;
    if (won) profile.stats.gamesWon += 1;

    if (isX01) {
      profile.stats.x01Darts += mp.x01.dartsThrown;
      profile.stats.x01Points += mp.x01.totalPoints;
      profile.stats.highestTurn = Math.max(profile.stats.highestTurn, mp.x01.highestTurn);
      profile.stats.highestCheckout = Math.max(profile.stats.highestCheckout, mp.x01.highestCheckout);
    } else {
      profile.stats.cricketDarts += mp.cricket.dartsThrown;
      profile.stats.cricketMarks += mp.cricket.totalMarks;
    }
  });

  const entry = {
    id: match.id,
    finishedAt: new Date().toISOString(),
    mode: match.mode,
    doubleOut: match.doubleOut,
    legsToWin: match.legsToWin,
    winnerName: match.players[match.winnerIndex].name,
    players: summaryPlayers,
  };

  return {
    ...store,
    players: updatedPlayers,
    history: [entry, ...store.history].slice(0, 30),
  };
}
