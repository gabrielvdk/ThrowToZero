import { getCricketSectors } from './dart.js';
import { initInstallPrompt } from './install.js';
import { getCheckoutSuggestion } from './checkout.js';
import {
  canFinishWithTotal,
  createMatch,
  getActiveX01EffectiveScore,
  getPreviousBotTurn,
  getRematchStarter,
  getThreeDartAverage,
  isMatchOver,
  isPossibleTurnTotal,
  nextLeg,
  nextTurn,
  playBotDart,
  playBotsUntilHuman,
  throwDart,
  throwTurnTotal,
  undoToHuman,
} from './engine.js';
import {
  createEmptyStats,
  loadStore,
  recordCompletedMatch,
  renameSavedPlayer,
  saveStore,
  upsertSavedPlayer,
} from './storage.js';
import { createWakeLockController } from './wake-lock.js';
import { getAdaptiveTarget } from './bot.js';
import { ICONS, renderCricketMarkSvg } from './icons.js';
import {
  INPUT_MODES,
  availableInputModes,
  effectiveInputMode,
  getCheckoutInfo,
  getHintDart,
  renderBoardInput,
  renderPadInput,
  renderRowsInput,
  renderTotalInput,
} from './input-modes.js';

const THEME_LABELS = { system: 'Systeem', light: 'Licht', dark: 'Donker' };

let store = loadStore();

// Lobby-opstelling: de spelers van het vorige potje staan weer klaar
const initialRoster = (store.preferences.lastRoster || [])
  .map((id) => store.players.find((p) => p.id === id))
  .filter(Boolean)
  .slice(0, 4)
  .map((p) => ({ id: p.id, name: p.name, isBot: false }));

const ui = {
  screen: 'lobby', // 'lobby' | 'match'
  modal: null, // null | 'stats' | 'settings' | 'confirm-exit'
  mode: store.preferences.mode || '501',
  doubleOut: store.preferences.doubleOut ?? true,
  cricketBull: store.preferences.cricketBull ?? true,
  bestOf: [1, 3, 5].includes(store.preferences.bestOf) ? store.preferences.bestOf : 1,
  roster: initialRoster,
  botEnabled: Boolean(store.preferences.botEnabled),
  botAverage: store.preferences.botAverage || 50,
  botMpr: store.preferences.botMpr || 2,
  botAdaptive: Boolean(store.preferences.botAdaptive),
  botPace: store.preferences.botPace === 'darts' ? 'darts' : 'instant',
  newPlayerDraft: '',
  editingIdx: null, // index in roster waarvan de naam bewerkt wordt
  inputMode: store.preferences.inputMode || 'rows',
  inputAsked: Boolean(store.preferences.inputAsked), // eenmalige vraag bij het eerste potje
  totalDraft: '',
  inputMenuOpen: false,
  finishPrompt: null, // { total } bij Beurttotaal: met de hoeveelste pijl uitgegooid?
  multiplier: 1,
  match: null,
  matchSaved: false,
  wakeLockEnabled: true,
  wakeStatus: { supported: false, active: false },
};

const appEl = document.getElementById('app');
const snackEl = document.getElementById('snackbar');
let snackTimer = null;
let installPrompt = null;

const wakeLock = createWakeLockController((status) => {
  ui.wakeStatus = status;
  if (ui.screen === 'match') render();
});

function showSnack(text) {
  snackEl.textContent = text;
  snackEl.classList.add('show');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => snackEl.classList.remove('show'), 2600);
}

function applyTheme() {
  const theme = store.preferences.theme || 'system';
  document.documentElement.setAttribute('data-theme', theme);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function persistPrefs() {
  store = {
    ...store,
    preferences: {
      ...store.preferences,
      mode: ui.mode,
      doubleOut: ui.doubleOut,
      cricketBull: ui.cricketBull,
      bestOf: ui.bestOf,
      inputMode: ui.inputMode,
      inputAsked: ui.inputAsked,
      lastRoster: ui.roster.map((r) => r.id),
      botEnabled: ui.botEnabled,
      botAverage: ui.botAverage,
      botMpr: ui.botMpr,
      botAdaptive: ui.botAdaptive,
      botPace: ui.botPace,
    },
  };
  saveStore(store);
}

function commitRename(idx, value) {
  const entry = ui.roster[idx];
  ui.editingIdx = null;
  if (!entry) return render();
  const clean = String(value || '').trim();
  if (!clean || clean === entry.name) return render();
  const res = renameSavedPlayer(store, entry.id, clean);
  if (res.error === 'exists') {
    showSnack(`Er is al een speler die ${clean} heet`);
    return render();
  }
  store = res.store;
  saveStore(store);
  ui.roster = ui.roster.map((r, i) => (i === idx ? { ...r, name: clean } : r));
  persistPrefs();
  render();
}

function currentInputMode() {
  return effectiveInputMode(ui.inputMode, ui.match ? ui.match.mode : ui.mode);
}

function setInputMode(mode) {
  ui.inputMenuOpen = false;
  ui.inputMode = mode;
  ui.totalDraft = '';
  ui.finishPrompt = null;
  ui.multiplier = 1;
  persistPrefs();
  render();
}

function botLevelText() {
  if (ui.botAdaptive) return 'Past zich tijdens het potje aan jouw niveau aan';
  return ui.mode === 'cricket'
    ? `Gooit gemiddeld MPR ${ui.botMpr.toFixed(1)}`
    : `Gooit gemiddeld ${ui.botAverage} per beurt`;
}

function priorLevel(rosterEntry) {
  const saved = store.players.find((s) => s.id === rosterEntry.id)
    || store.players.find((s) => s.name.toLowerCase() === String(rosterEntry.name).toLowerCase());
  const st = saved?.stats;
  if (!st) return {};
  return {
    ...(st.x01Darts >= 15 ? { priorAvg: (st.x01Points / st.x01Darts) * 3 } : {}),
    ...(st.cricketDarts >= 15 ? { priorMpr: (st.cricketMarks / st.cricketDarts) * 3 } : {}),
  };
}

function getEffectiveRoster() {
  const list = ui.roster.map((r) => ({ ...r, ...priorLevel(r) }));
  if (ui.botEnabled && list.length < 4) {
    const cricket = ui.mode === 'cricket';
    list.push({
      id: 'dartbot',
      name: ui.botAdaptive ? 'DartBot (adaptief)' : cricket ? `DartBot (MPR ${ui.botMpr.toFixed(1)})` : `DartBot (${ui.botAverage})`,
      isBot: true,
      botAverage: ui.botAverage,
      ...(cricket && !ui.botAdaptive ? { botMpr: ui.botMpr } : {}),
      ...(ui.botAdaptive ? { botAdaptive: true } : {}),
    });
  }
  return list;
}

function startNewMatch(starterIndex = 0) {
  stopBotTimer();
  const roster = getEffectiveRoster();
  if (!ui.roster.length) {
    showSnack('Voeg eerst een speler toe');
    document.getElementById('new-player-input')?.focus();
    return;
  }
  // Eenmalig, bij het eerste potje: hoe wil je scoren?
  if (!ui.inputAsked) {
    ui.modal = 'input-pick';
    render();
    document.querySelector('[data-pick-input].active')?.focus();
    return;
  }
  persistPrefs();
  ui.match = createMatch({
    mode: ui.mode,
    doubleOut: ui.doubleOut,
    cricketBull: ui.cricketBull,
    bestOf: ui.bestOf,
    starterIndex,
    players: roster,
  });
  ui.matchSaved = false;
  ui.multiplier = 1;
  ui.totalDraft = '';
  ui.finishPrompt = null;
  ui.screen = 'match';
  ui.modal = null;
  if (ui.wakeLockEnabled) {
    wakeLock.setEnabled(true);
  }
  startBotIfActive();
}

function commitMatchResultIfNeeded() {
  if (ui.match && isMatchOver(ui.match) && !ui.matchSaved) {
    store = recordCompletedMatch(store, ui.match);
    saveStore(store);
    ui.matchSaved = true;
  }
}

function exitToLobby() {
  stopBotTimer();
  commitMatchResultIfNeeded();
  wakeLock.setEnabled(false);
  ui.screen = 'lobby';
  ui.modal = null;
  ui.match = null;
  render();
}

function handleThrow(sector, multiplier) {
  if (!ui.match || ui.match.finished) return;
  const active = ui.match.players[ui.match.activePlayerIndex];
  if (active.isBot) return;

  ui.match = throwDart(ui.match, sector, multiplier);
  ui.multiplier = 1;
  render();
}

/* Tempo van de bot: direct de score, of pijl voor pijl */

const BOT_DART_MS = 750;
const BOT_PASS_MS = 900;
let botTimer = null;

function stopBotTimer() {
  clearTimeout(botTimer);
  botTimer = null;
}

function isBotActive(match) {
  return !match.finished && match.players[match.activePlayerIndex].isBot;
}

function scheduleBotStep() {
  stopBotTimer();
  if (!ui.match || !isBotActive(ui.match)) return;
  const { busted, darts } = ui.match.currentTurn;
  const turnDone = busted || darts.length >= 3;
  botTimer = setTimeout(() => {
    ui.match = turnDone ? nextTurn(ui.match) : playBotDart(ui.match);
    render();
    scheduleBotStep();
  }, turnDone ? BOT_PASS_MS : BOT_DART_MS);
}

/** Is de bot aan de beurt, laat hem dan gooien (direct of pijl voor pijl). Tekent altijd opnieuw. */
function startBotIfActive() {
  if (ui.botPace === 'instant') ui.match = playBotsUntilHuman(ui.match);
  render();
  scheduleBotStep();
}

function handleNextTurn() {
  if (!ui.match || ui.match.finished) return;
  // Tijdens de botbeurt betekent dit "overslaan"; pas na de eerste pijl, zodat dubbel tikken niets doet
  if (ui.match.currentTurn.darts.length === 0) return;
  stopBotTimer();
  if (isBotActive(ui.match)) {
    ui.match = playBotsUntilHuman(ui.match);
    render();
    return;
  }

  ui.match = nextTurn(ui.match);
  ui.multiplier = 1;
  ui.totalDraft = '';

  // De bot geeft de beurt altijd zelf door; de banner toont wat hij gooide
  startBotIfActive();
}

function handleNextLeg() {
  if (!ui.match) return;
  ui.match = nextLeg(ui.match);
  ui.modal = null;
  ui.multiplier = 1;
  ui.totalDraft = '';
  ui.finishPrompt = null;
  startBotIfActive(); // de bot kan deze leg beginnen
}

function handleUndo() {
  if (!ui.match || ui.match.undoStack.length === 0) return;
  stopBotTimer();
  ui.match = undoToHuman(ui.match);
  ui.matchSaved = false;
  ui.multiplier = 1;
  ui.totalDraft = '';
  ui.finishPrompt = null;
  // Begon de bot de wedstrijd, dan kom je bij het begin uit en gooit hij opnieuw
  startBotIfActive();
}

/* Beurttotaal */

function handleTotalKey(key) {
  if (key === 'back') {
    ui.totalDraft = ui.totalDraft.slice(0, -1);
  } else if (ui.totalDraft.length < 3) {
    const candidate = (ui.totalDraft + key).replace(/^0+(?=\d)/, '');
    if (Number(candidate) > 180) {
      showSnack('Maximaal 180 per beurt');
      return;
    }
    ui.totalDraft = candidate;
  }
  render();
}

function submitTotal(total, dartsUsed = 3) {
  const match = ui.match;
  const active = match.players[match.activePlayerIndex];
  ui.match = throwTurnTotal(match, total, dartsUsed);
  ui.totalDraft = '';
  ui.finishPrompt = null;
  if (ui.match.finished) return render();
  if (ui.match.currentTurn.busted) showSnack(`Bust! ${active.name} blijft op ${active.x01.score}`);
  handleNextTurn();
}

function handleTotalConfirm(totalArg) {
  const match = ui.match;
  if (!match || match.finished || match.currentTurn.darts.length > 0) return;
  const total = totalArg ?? (ui.totalDraft === '' ? null : Number(ui.totalDraft));
  if (total === null) {
    showSnack('Tik eerst de score van de beurt');
    return;
  }
  if (!isPossibleTurnTotal(total)) {
    showSnack(`${total} kun je niet met drie pijlen gooien`);
    return;
  }
  if (canFinishWithTotal(match, total)) {
    // Met de hoeveelste pijl? Alleen vragen als er echt iets te kiezen valt.
    const options = [1, 2, 3].filter((n) => getCheckoutSuggestion(total, n, match.doubleOut));
    if (options.length === 1) return submitTotal(total, options[0]);
    ui.finishPrompt = { total };
    return render();
  }
  submitTotal(total);
}

function isEffectiveDark() {
  const pref = store.preferences.theme || 'system';
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

function getThemeToggleIcon() {
  return isEffectiveDark() ? ICONS.sun : ICONS.theme;
}

function cycleTheme() {
  const next = isEffectiveDark() ? 'light' : 'dark';
  store = {
    ...store,
    preferences: { ...store.preferences, theme: next },
  };
  saveStore(store);
  applyTheme();
  showSnack(`Thema: ${THEME_LABELS[next]}`);
  render();
}

function setTheme(theme) {
  store = {
    ...store,
    preferences: { ...store.preferences, theme },
  };
  saveStore(store);
  applyTheme();
  render();
}

/* ---------------- Rendering: Lobby ---------------- */

function renderLegsRow(playerCount) {
  const solo = playerCount < 2;
  const bestOf = solo ? 1 : ui.bestOf;
  const sub = solo ? 'Vanaf 2 spelers'
    : bestOf === 1 ? 'Eén potje beslist'
      : `Best of ${bestOf}: eerst bij ${Math.ceil(bestOf / 2)} wint`;
  return `
    <div class="group-row legs-row">
      <div class="row-main">
        <span class="row-title">Legs</span>
        <span class="row-sub">${sub}</span>
      </div>
      <div class="seg-toggle" role="radiogroup" aria-label="Aantal legs">
        ${[1, 3, 5].map((n) => `
          <button role="radio" aria-checked="${bestOf === n}" class="${bestOf === n ? 'active' : ''}" data-best-of="${n}" ${solo ? 'disabled' : ''} aria-label="${n === 1 ? '1 leg' : `Best of ${n}`}">${n}</button>
        `).join('')}
      </div>
    </div>
  `;
}

function currentBotChoice() {
  if (!ui.botEnabled) return 'none';
  return ui.botPace;
}

function renderBotChoices() {
  const full = ui.roster.length >= 4;
  const choices = [
    { id: 'none', title: 'Geen bot', sub: 'Alleen echte spelers' },
    { id: 'instant', title: 'Bot met directe score', sub: 'Geen wachttijd, jij bent meteen weer' },
    { id: 'darts', title: 'Bot die pijl voor pijl gooit', sub: 'Kijk mee, ± 3 seconden per beurt' },
  ];
  const current = full ? 'none' : currentBotChoice();
  return choices.map((c) => {
    const disabled = full && c.id !== 'none';
    return `
      <button class="group-row clickable ${c.id === current ? 'selected' : ''}" role="radio" aria-checked="${c.id === current}" data-bot-choice="${c.id}" ${disabled ? 'disabled' : ''}>
        <div class="row-main">
          <span class="row-title">${c.title}</span>
          <span class="row-sub">${disabled ? 'Maximaal 4 spelers bereikt' : c.sub}</span>
        </div>
        <span class="radio-dot" aria-hidden="true"></span>
      </button>
    `;
  }).join('');
}

function renderLobby() {
  const roster = getEffectiveRoster();
  const availableSaved = store.players.filter(
    (sp) => !ui.roster.some((rp) => rp.id === sp.id || rp.name.toLowerCase() === sp.name.toLowerCase())
  );
  const modeMeta = {
    '101': 'Snel potje',
    '301': 'Kort duel',
    '501': 'Klassieker',
    cricket: ui.cricketBull ? '20–15 + Bull' : '20–15',
  };

  return `
    <header class="topbar">
      <div class="topbar-brand">
        <img class="topbar-logo" src="./icon-mark.svg" alt="" />
        <h1 class="topbar-title">Throw to Zero</h1>
      </div>
      <div class="topbar-actions">
        <button class="icon-btn" data-action="open-stats" title="Statistieken & Historie" aria-label="Statistieken en historie">
          ${ICONS.stats}
        </button>
        <button class="icon-btn" data-action="cycle-theme" title="Thema (${THEME_LABELS[store.preferences.theme]})" aria-label="Wissel thema">
          ${getThemeToggleIcon()}
        </button>
        <button class="icon-btn" data-action="open-settings" title="Instellingen" aria-label="Instellingen">
          ${ICONS.settings}
        </button>
      </div>
    </header>

    <main class="lobby-shell">
      <div class="lobby-hero">
        <div>
          <h2>Nieuw potje opzetten</h2>
          <p>${ui.roster.length ? 'Tik op een naam om hem te wijzigen' : 'Wie gooit er mee?'}</p>
        </div>
        ${roster.length ? `<span class="tag orange">${roster.length === 1 ? 'Solo oefenen' : `${roster.length} spelers`}</span>` : ''}
      </div>

      <div class="lobby-grid">
        <section>
          <div class="section-label">Speltype</div>
          <div class="group">
            <div class="group-row">
              <div class="mode-grid">
                ${['101', '301', '501', 'cricket'].map((m) => `
                  <button class="mode-btn ${ui.mode === m ? 'active' : ''}" data-mode="${m}">
                    <span>${m === 'cricket' ? 'Cricket' : m}</span>
                    <small>${modeMeta[m]}</small>
                  </button>
                `).join('')}
              </div>
            </div>
          </div>

          <div class="section-label">Spelregels</div>
          <div class="group">
            ${ui.mode !== 'cricket' ? `
              <button class="group-row clickable" data-action="toggle-double-out" role="switch" aria-checked="${ui.doubleOut}">
                <div class="row-main">
                  <span class="row-title">Double Out</span>
                  <span class="row-sub">${ui.doubleOut ? 'Uitgooien met een dubbel of Double Bull' : 'Straight Out: elke pijl op 0 wint'}</span>
                </div>
                <span class="switch ${ui.doubleOut ? 'on' : ''}"></span>
              </button>
            ` : `
              <button class="group-row clickable" data-action="toggle-cricket-bull" role="switch" aria-checked="${ui.cricketBull}">
                <div class="row-main">
                  <span class="row-title">Bull meespelen</span>
                  <span class="row-sub">${ui.cricketBull ? 'Sluit 20 t/m 15 + Bull (3×). Scoor punten zolang een tegenstander open is.' : 'Geen Bull: alleen 20 t/m 15 sluiten. Sneller potje.'}</span>
                </div>
                <span class="switch ${ui.cricketBull ? 'on' : ''}"></span>
              </button>
            `}
            ${renderLegsRow(roster.length)}
          </div>

          <div class="section-label">Oefenen met DartBot</div>
          <div class="group" role="radiogroup" aria-label="DartBot">
            ${renderBotChoices()}
          </div>
        </section>

        <section>
          <div class="section-label">Spelers (1 t/m 4)</div>
          <div class="group">
            ${ui.roster.map((p, idx) => ui.editingIdx === idx ? `
              <form class="group-row add-row editing" data-action="rename-form" data-idx="${idx}">
                <span class="roster-badge">${idx + 1}</span>
                <input id="rename-input" type="text" maxlength="24" value="${escapeHtml(p.name)}" enterkeyhint="done" aria-label="Nieuwe naam" autocomplete="off" />
                <button type="submit" class="icon-btn on-surface" aria-label="Naam opslaan">${ICONS.check}</button>
              </form>
            ` : `
              <div class="group-row">
                <button class="name-btn" data-edit-player="${idx}" aria-label="Naam van ${escapeHtml(p.name)} wijzigen">
                  <span class="roster-badge">${idx + 1}</span>
                  <span class="row-main">
                    <span class="row-title">${escapeHtml(p.name)} <span class="edit-ic">${ICONS.edit}</span></span>
                    <span class="row-sub">${formatSavedSummary(p.id, p.name)}</span>
                  </span>
                </button>
                <button class="icon-btn on-surface" data-remove-player="${idx}" aria-label="Haal ${escapeHtml(p.name)} uit dit potje">
                  ${ICONS.close}
                </button>
              </div>
            `).join('')}

            ${ui.botEnabled && ui.roster.length < 4 ? `
              <div class="group-row bot-row">
                <div style="display:flex;align-items:center;gap:12px;">
                  <span class="roster-badge bot">B</span>
                  <div class="row-main">
                    <span class="row-title">DartBot</span>
                    <span id="bot-avg-label" class="row-sub">${botLevelText()}</span>
                  </div>
                </div>
                <div class="bot-controls">
                  <div class="seg-toggle" role="radiogroup" aria-label="Niveau DartBot">
                    <button role="radio" aria-checked="${!ui.botAdaptive}" class="${!ui.botAdaptive ? 'active' : ''}" data-action="bot-fixed">Vast</button>
                    <button role="radio" aria-checked="${ui.botAdaptive}" class="${ui.botAdaptive ? 'active' : ''}" data-action="bot-adaptive">Adaptief</button>
                  </div>
                  ${ui.botAdaptive ? '' : ui.mode === 'cricket' ? `
                    <div class="range-wrap">
                      <input type="range" min="0.8" max="4.5" step="0.1" value="${ui.botMpr}" data-action="bot-mpr" aria-label="DartBot MPR" />
                    </div>
                  ` : `
                    <div class="range-wrap">
                      <input type="range" min="25" max="90" step="5" value="${ui.botAverage}" data-action="bot-avg" aria-label="DartBot gemiddelde" />
                    </div>
                  `}
                </div>
              </div>
            ` : ''}

            ${ui.roster.length + (ui.botEnabled ? 1 : 0) < 4 ? `
              <form class="group-row add-row" data-action="add-player-form">
                <input
                  id="new-player-input"
                  type="text"
                  maxlength="24"
                  placeholder="${ui.roster.length ? 'Speler toevoegen…' : 'Naam van de eerste speler…'}"
                  enterkeyhint="done"
                  autocomplete="off"
                  value="${escapeHtml(ui.newPlayerDraft)}"
                />
                <button type="submit" class="icon-btn on-surface" aria-label="Speler toevoegen">
                  ${ICONS.plus}
                </button>
              </form>
            ` : ''}
          </div>

          ${availableSaved.length > 0 && ui.roster.length + (ui.botEnabled ? 1 : 0) < 4 ? `
            <div class="section-label">Opgeslagen spelers</div>
            <div class="group">
              <div class="group-row">
                <div class="chips-wrap">
                  ${availableSaved.map((sp) => `
                    <button class="chip" data-add-saved="${escapeHtml(sp.id)}">
                      ${ICONS.plus}
                      <span>${escapeHtml(sp.name)}</span>
                    </button>
                  `).join('')}
                </div>
              </div>
            </div>
          ` : ''}
        </section>
      </div>
    </main>

    <button class="fab-start ${ui.roster.length ? '' : 'waiting'}" data-action="start-match">
      ${ICONS.play}
      <span>${ui.roster.length ? 'Start potje' : 'Voeg eerst een speler toe'}</span>
    </button>
  `;
}

function formatSavedSummary(id, name) {
  const found = store.players.find(
    (p) => p.id === id || p.name.toLowerCase() === name.toLowerCase()
  );
  if (!found || found.stats.gamesPlayed === 0) return 'Nieuwe speler';
  const s = found.stats;
  const avg = s.x01Darts > 0 ? ((s.x01Points / s.x01Darts) * 3).toFixed(1) : '—';
  return `${s.gamesWon}/${s.gamesPlayed} gewonnen · gem. ${avg}`;
}

/* ---------------- Rendering: Match View ---------------- */

/** Gewonnen legs als bolletjes; alleen bij best of 3 of 5. */
function renderLegDots(match, player) {
  if (match.legsToWin < 2) return '';
  return `
    <span class="leg-dots" role="img" aria-label="${player.legs} van ${match.legsToWin} legs gewonnen">
      ${Array.from({ length: match.legsToWin }, (_, i) => `<i class="${i < player.legs ? 'won' : ''}"></i>`).join('')}
    </span>
  `;
}

function renderBotBanner(match) {
  if (isBotActive(match)) {
    const { darts, turnPoints, busted } = match.currentTurn;
    const points = match.mode === 'cricket' || !darts.length ? '' : busted ? ' (bust)' : ` (${turnPoints})`;
    return `
      <div class="turn-banner" role="status">
        <span><strong>${escapeHtml(match.players[match.activePlayerIndex].name)}</strong> gooit${darts.length ? ` ${darts.map((d) => d.label).join(' · ')}${points}` : '…'}</span>
      </div>
    `;
  }
  const last = getPreviousBotTurn(match);
  if (!last) return '';
  const { player, turn } = last;
  const result = match.mode === 'cricket' ? '' : turn.busted ? ' (bust)' : ` (${turn.points})`;
  return `
    <div class="turn-banner" role="status">
      <span><strong>${escapeHtml(player.name)}</strong> gooide ${turn.darts.map((d) => d.label).join(' · ')}${result}</span>
    </div>
  `;
}

/** Beurtverloop zoals op een krijtbord: nieuwste beurt boven. Vult de vrije ruimte op een tablet. */
function renderTurnLog(player) {
  const turns = player.x01.turns;
  if (!turns.length) return '<div class="turn-log"></div>';
  let rest = player.x01.score;
  const rows = turns.map((_, i) => turns[turns.length - 1 - i]).map((turn) => {
    const row = { turn, rest };
    rest += turn.points;
    return row;
  });
  return `
    <div class="turn-log">
      <ol class="tabular" aria-label="Beurten van ${escapeHtml(player.name)}">
        <li class="turn-log-head"><span>Worp</span><span>Score</span><span>Rest</span></li>
        ${rows.map(({ turn, rest: left }) => `
          <li>
            <span class="turn-log-darts">${turn.darts.some((d) => d.isTotal) ? '' : turn.darts.map((d) => d.label).join(' · ')}</span>
            <span class="turn-log-score ${turn.points >= 100 ? 'high' : ''}">${turn.busted ? 'Bust' : turn.points}</span>
            <span class="turn-log-rest">${left}</span>
          </li>
        `).join('')}
      </ol>
    </div>
  `;
}

function renderX01Board(match) {
  const soloClass = match.players.length === 1 ? 'solo' : '';
  const activeIdx = match.activePlayerIndex;
  const activePlayer = match.players[activeIdx];
  const checkoutLabels = { now: 'Uitgooien', next: 'Volgende beurt', later: 'Kan uit' };

  return `
    <div class="board-pane">
      <div class="x01-cards ${soloClass}" data-count="${match.players.length}">
        ${match.players.map((p, idx) => {
          const isActive = idx === activeIdx && !match.finished;
          const displayScore = isActive ? getActiveX01EffectiveScore(match) : p.x01.score;
          const avg = getThreeDartAverage(p, match.mode, match.currentTurn, isActive);
          const lastTurn = p.x01.turns[p.x01.turns.length - 1];
          const checkout = getCheckoutInfo(match, idx);

          return `
            <article class="player-card ${isActive ? 'active' : ''}">
              <div class="player-card-head">
                <div class="player-name">
                  <span>${escapeHtml(p.name)}</span>
                  ${p.isBot ? `<span class="tag neutral">${p.botAdaptive ? `Bot · ~${Math.round(getAdaptiveTarget(match))}` : 'Bot'}</span>` : ''}
                </div>
                <div class="player-head-end">
                  ${isActive ? '<span class="tag orange-solid">Aan de beurt</span>' : ''}
                  ${renderLegDots(match, p)}
                </div>
              </div>

              <div class="player-score tabular">${displayScore}</div>

              ${checkout ? `
                <div class="checkout-box ${checkout.kind}">
                  <span>${checkoutLabels[checkout.kind]}</span>
                  <div class="checkout-route">
                    ${checkout.route.map((step) => `<span class="checkout-step">${step}</span>`).join('')}
                  </div>
                </div>
              ` : ''}

              ${renderTurnLog(p)}

              <div class="player-meta tabular">
                <span>Gem: <strong>${avg.toFixed(1)}</strong></span>
                <span>Hoogste: <strong>${p.x01.highestTurn}</strong></span>
                <span>${lastTurn ? `Vorige: ${lastTurn.busted ? 'Bust' : lastTurn.points}` : 'Start'}</span>
                <span>Pijlen: <strong>${p.x01.turns.reduce((sum, t) => sum + t.darts.length, 0) + (isActive ? match.currentTurn.darts.length : 0)}</strong></span>
              </div>
            </article>
          `;
        }).join('')}
      </div>

      ${match.currentTurn.busted && !activePlayer.isBot ? `
        <div class="turn-banner bust">
          <strong>BUST! Score blijft ${activePlayer.x01.score}.</strong>
          <span>Tik op Volgende of Ongedaan maken.</span>
        </div>
      ` : renderBotBanner(match)}
    </div>
  `;
}

function renderCricketBoard(match) {
  const activeIdx = match.activePlayerIndex;

  return `
    <div class="board-pane">
      <div class="cricket-card">
        <table class="cricket-table">
          <thead>
            <tr>
              <th>Sector</th>
              ${match.players.map((p, idx) => `
                <th class="${idx === activeIdx && !match.finished ? 'active-col' : ''}">
                  <div>${escapeHtml(p.name)}</div>
                  ${renderLegDots(match, p)}
                  ${p.botAdaptive ? `<div class="bot-level">nu ~MPR ${getAdaptiveTarget(match).toFixed(1)}</div>` : ''}
                  ${idx === activeIdx && !match.finished ? '<span class="tag orange-solid" style="margin-top:4px;">Aan de beurt</span>' : ''}
                </th>
              `).join('')}
            </tr>
          </thead>
          <tbody>
            ${getCricketSectors(match).map((sec) => `
              <tr>
                <td class="cricket-sector-cell tabular">${sec === 25 ? 'Bull' : sec}</td>
                ${match.players.map((p, idx) => {
                  const count = p.cricket.marks[sec];
                  const isActive = idx === activeIdx && !match.finished;
                  return `
                    <td class="cricket-mark-cell ${isActive ? 'active-col' : ''} ${count >= 3 ? 'closed' : ''}">
                      ${renderCricketMarkSvg(count)}
                    </td>
                  `;
                }).join('')}
              </tr>
            `).join('')}
            <tr class="cricket-score-row">
              <td style="font-size:13px;color:var(--on-variant);text-align:center;">Punten</td>
              ${match.players.map((p, idx) => {
                const mpr = getThreeDartAverage(p, 'cricket');
                return `
                  <td class="tabular">
                    <div>${p.cricket.score}</div>
                    <div style="font-size:12px;font-weight:500;color:var(--on-variant);">MPR ${mpr.toFixed(1)}</div>
                  </td>
                `;
              }).join('')}
            </tr>
          </tbody>
        </table>
      </div>

      ${renderBotBanner(match)}
    </div>
  `;
}

function renderInputPane(match) {
  const activeIdx = match.activePlayerIndex;
  const activePlayer = match.players[activeIdx];
  const nextIdx = (activeIdx + 1) % match.players.length;
  const nextPlayer = match.players[nextIdx];
  const turn = match.currentTurn;
  const mode = currentInputMode();
  const locked = match.finished || turn.busted || turn.darts.length >= 3 || activePlayer.isBot;
  const hint = locked ? null : getHintDart(match);

  const nextLabel = match.players.length === 1
    ? 'Volgende beurt'
    : `Volgende → ${nextPlayer.name}`;

  // Bij Beurttotaal is de grote knop "Invoeren" zolang de beurt nog leeg is
  const botActive = isBotActive(match);
  const totalEntry = mode === 'total' && !activePlayer.isBot && turn.darts.length === 0 && !match.finished;
  const canNext = totalEntry ? ui.totalDraft !== '' && !ui.finishPrompt : !match.finished && turn.darts.length >= 1;
  const buttonLabel = botActive ? 'Overslaan' : totalEntry
    ? (match.players.length === 1 ? 'Invoeren' : `Invoeren → ${nextPlayer.name}`)
    : nextLabel;

  let body;
  if (mode === 'total') {
    body = renderTotalInput(match, { locked: match.finished || botActive, waitingFor: botActive ? escapeHtml(activePlayer.name) : '', draft: ui.totalDraft, finishPrompt: ui.finishPrompt });
  } else if (mode === 'rows') {
    body = renderRowsInput(match, { locked, hint });
  } else if (mode === 'board') {
    body = renderBoardInput(match, { locked, hint });
  } else {
    body = renderPadInput(match, { locked, multiplier: ui.multiplier, hint });
  }

  const showSlots = mode !== 'total';

  return `
    <section class="input-pane mode-${mode}">
      ${showSlots ? `
        <div class="dart-slots">
          ${[0, 1, 2].map((slotIdx) => {
            const dart = turn.darts[slotIdx];
            const isNext = !dart && slotIdx === turn.darts.length && !turn.busted && !match.finished;
            const isBustSlot = turn.busted && slotIdx === turn.darts.length - 1;
            return `
              <div class="dart-slot ${dart ? 'filled' : ''} ${isNext ? 'next-up' : ''} ${isBustSlot ? 'busted' : ''}">
                ${dart ? `<span>${dart.label || '–'}</span><small>${dart.points} pt</small>` : `<small>Pijl ${slotIdx + 1}</small>`}
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      ${body}

      <button class="next-btn" data-action="${totalEntry ? 'confirm-total' : 'next-turn'}" ${canNext ? '' : 'disabled'}>
        <span>${escapeHtml(buttonLabel)}</span>
        ${ICONS.next}
      </button>
    </section>
  `;
}

function renderInputMenu(match) {
  const current = currentInputMode();
  return `
    <div class="dd ${ui.inputMenuOpen ? 'open' : ''}">
      <button class="dd-trigger" data-action="toggle-input-menu" aria-haspopup="listbox" aria-expanded="${ui.inputMenuOpen}" title="Invoer wisselen">
        ${ICONS.input}
        <span class="dd-label">${INPUT_MODES[current].label}</span>
        <span class="dd-short">${INPUT_MODES[current].short}</span>
        <span class="dd-caret" aria-hidden="true">${ICONS.caret}</span>
      </button>
      ${ui.inputMenuOpen ? `
        <div class="dd-menu" role="listbox" aria-label="Invoer">
          <div class="dd-head">Invoer</div>
          ${availableInputModes(match.mode).map((m) => `
            <button class="dd-item ${m === current ? 'active' : ''}" role="option" aria-selected="${m === current}" data-input-mode="${m}">
              <span class="dd-ic">${ICONS['mode_' + m]}</span>
              <span class="dd-text">
                <span class="dd-title">${INPUT_MODES[m].label}</span>
                <span class="dd-sub">${INPUT_MODES[m].sub}</span>
              </span>
              <span class="dd-check">${m === current ? ICONS.check : ''}</span>
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

function renderMatch() {
  const match = ui.match;
  const modeLabel = match.mode === 'cricket'
    ? (match.cricketBull === false ? 'Cricket · Geen Bull' : 'Cricket')
    : `${match.mode} · ${match.doubleOut ? 'Double Out' : 'Straight Out'}`;

  return `
    <div class="match-shell">
      <header class="match-bar">
        <div class="match-bar-left">
          <button class="pill-btn" data-action="request-exit">
            ${ICONS.back}
            <span>Terug</span>
          </button>
          <span class="tag blue mode-tag">${modeLabel}</span>
          <span class="tag neutral tabular round-tag">${match.legsToWin > 1 ? `Leg ${match.leg} · ` : ''}Ronde ${match.round}</span>
        </div>

        <div class="match-bar-right">
          ${ui.wakeStatus.supported ? `
            <span class="wake-pill" title="Houdt het tabletscherm wakker tijdens het potje">
              <span class="wake-dot ${ui.wakeStatus.active ? 'on' : ''}"></span>
              <span>${ui.wakeStatus.active ? 'Scherm aan' : 'Wake-lock uit'}</span>
            </span>
          ` : ''}
          <button
            class="pill-btn orange-soft"
            data-action="undo"
            ${match.undoStack.length === 0 ? 'disabled' : ''}
            title="Stap terug (Ctrl+Z)"
          >
            ${ICONS.undo}
            <span>Ongedaan maken</span>
          </button>
          ${renderInputMenu(match)}
          <button class="icon-btn on-surface" data-action="cycle-theme" aria-label="Wissel thema">
            ${getThemeToggleIcon()}
          </button>
        </div>
      </header>

      <div class="match-grid">
        ${match.mode === 'cricket' ? renderCricketBoard(match) : renderX01Board(match)}
        ${renderInputPane(match)}
      </div>
    </div>
  `;
}

/* ---------------- Modals ---------------- */

function renderWinnerModal() {
  const match = ui.match;
  if (!match?.finished || match.winnerIndex === null) return '';
  const winner = match.players[match.winnerIndex];
  const matchOver = isMatchOver(match);
  const withLegs = match.legsToWin > 1;
  const nextStarter = match.players[(match.legStarterIndex + 1) % match.players.length];

  return `
    <div class="backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Uitslag">
        <div class="sheet-head">
          <h3>${escapeHtml(winner.name)} wint${matchOver ? '!' : ` leg ${match.leg}`}</h3>
          <span class="tag orange-solid">${match.mode === 'cricket' ? 'Cricket' : match.mode}</span>
        </div>

        <div class="group">
          ${match.players.map((p, idx) => {
            const isX01 = match.mode !== 'cricket';
            const avg = getThreeDartAverage(p, match.mode);
            const darts = isX01 ? p.x01.dartsThrown : p.cricket.dartsThrown;
            return `
              <div class="group-row ${idx === match.winnerIndex ? 'selected' : ''}">
                <div class="row-main">
                  <span class="row-title">${escapeHtml(p.name)}</span>
                  <span class="row-sub tabular">
                    ${isX01
                      ? `${darts} pijlen · Gem. ${avg.toFixed(1)} · Hoogste ${p.x01.highestTurn}`
                      : `${darts} pijlen · MPR ${avg.toFixed(1)} · ${p.cricket.score} pt`}
                  </span>
                </div>
                <span class="tag tabular ${idx === match.winnerIndex ? 'orange-solid' : 'neutral'}">
                  ${withLegs ? `${p.legs} ${p.legs === 1 ? 'leg' : 'legs'}` : idx === match.winnerIndex ? 'Winnaar' : isX01 ? `${p.x01.score} over` : `${p.cricket.score} pt`}
                </span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="sheet-actions">
          <button class="btn-tonal" data-action="undo">
            ${ICONS.undo}
            <span>Laatste pijl terug</span>
          </button>
          ${matchOver ? `
            <button class="btn-tonal" data-action="exit-match">Terug naar start</button>
            <button class="btn-filled" data-action="rematch">${match.players.length > 1 ? `Opnieuw: ${escapeHtml(match.players[getRematchStarter(match)].name)} begint` : 'Opnieuw spelen'}</button>
          ` : `
            <button class="btn-tonal" data-action="request-exit">Stoppen</button>
            <button class="btn-filled" data-action="next-leg">${escapeHtml(`Leg ${match.leg + 1}: ${nextStarter.name} begint`)}</button>
          `}
        </div>
      </div>
    </div>
  `;
}

function renderStatsModal() {
  return `
    <div class="backdrop" data-action="close-modal-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Statistieken en historie">
        <div class="sheet-head">
          <h3>Statistieken & Historie</h3>
          <button class="icon-btn on-surface" data-action="close-modal" aria-label="Sluiten">${ICONS.close}</button>
        </div>

        <div class="section-label">Spelersprofielen</div>
        <div class="group">
          ${store.players.map((p) => {
            const s = p.stats;
            const avg = s.x01Darts > 0 ? ((s.x01Points / s.x01Darts) * 3).toFixed(1) : '—';
            const mpr = s.cricketDarts > 0 ? ((s.cricketMarks / s.cricketDarts) * 3).toFixed(1) : '—';
            return `
              <div class="group-row">
                <div class="row-main">
                  <span class="row-title">${escapeHtml(p.name)}</span>
                  <span class="row-sub tabular">x01 gem: ${avg} · Hoogste: ${s.highestTurn} · Checkout: ${s.highestCheckout} · Cricket MPR: ${mpr}</span>
                </div>
                <span class="tag orange">${s.gamesWon}/${s.gamesPlayed} winst</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="section-label">Laatste potjes</div>
        <div class="group">
          ${store.history.length === 0 ? `
            <div class="group-row">
              <span class="row-sub">Nog geen gespeelde potjes bewaard.</span>
            </div>
          ` : store.history.slice(0, 10).map((h) => `
            <div class="group-row">
              <div class="row-main">
                <span class="row-title">${h.mode === 'cricket' ? 'Cricket' : h.mode} — ${escapeHtml(h.winnerName)} won${h.legsToWin > 1 ? ` (${[...h.players].sort((a, b) => b.won - a.won).map((p) => p.legs).join('–')})` : ''}</span>
                <span class="row-sub">${h.players.map((p) => `${escapeHtml(p.name)} (${p.avg})`).join(' · ')}</span>
              </div>
              <span class="tag neutral">${new Date(h.finishedAt).toLocaleDateString('nl-NL')}</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderSettingsModal() {
  const curTheme = store.preferences.theme || 'system';
  return `
    <div class="backdrop" data-action="close-modal-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Instellingen">
        <div class="sheet-head">
          <h3>Instellingen</h3>
          <button class="icon-btn on-surface" data-action="close-modal" aria-label="Sluiten">${ICONS.close}</button>
        </div>

        <div class="section-label">Weergave</div>
        <div class="group">
          ${['system', 'light', 'dark'].map((t) => `
            <button class="group-row clickable ${curTheme === t ? 'selected' : ''}" data-set-theme="${t}">
              <span class="row-title">${THEME_LABELS[t]}</span>
              ${curTheme === t ? '<span class="tag orange-solid">Actief</span>' : ''}
            </button>
          `).join('')}
        </div>

        <div class="section-label">Tablet aan het bord</div>
        <div class="group">
          <button class="group-row clickable" data-action="toggle-wakelock" role="switch" aria-checked="${ui.wakeLockEnabled}">
            <div class="row-main">
              <span class="row-title">Scherm wakker houden (Wake Lock)</span>
              <span class="row-sub">Voorkomt dat de tablet vergrendelt tijdens het spelen</span>
            </div>
            <span class="switch ${ui.wakeLockEnabled ? 'on' : ''}"></span>
          </button>
        </div>

        <div class="section-label">Gegevens</div>
        <div class="group">
          <button class="group-row clickable" data-action="reset-stats">
            <div class="row-main">
              <span class="row-title" style="color:var(--error);">Historie & statistieken wissen</span>
              <span class="row-sub">Spelersnamen blijven bewaard</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderInputPickModal() {
  const current = currentInputMode();
  return `
    <div class="backdrop" data-action="close-modal-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Hoe wil je scoren?">
        <div class="sheet-head">
          <h3>Hoe wil je scoren?</h3>
          <button class="icon-btn on-surface" data-action="close-modal" aria-label="Sluiten">${ICONS.close}</button>
        </div>
        <div class="input-grid">
          ${availableInputModes(ui.mode).map((m) => `
            <button class="mode-btn ${m === current ? 'active' : ''}" data-pick-input="${m}">
              ${ICONS['mode_' + m]}
              <span>${INPUT_MODES[m].label}</span>
              <small>${INPUT_MODES[m].sub}</small>
            </button>
          `).join('')}
        </div>
        <p class="input-pick-hint">We vragen dit één keer. Wisselen kan altijd rechtsboven tijdens het potje.</p>
      </div>
    </div>
  `;
}

function renderConfirmExitModal() {
  return `
    <div class="backdrop" data-action="close-modal-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Potje stoppen">
        <div class="sheet-head">
          <h3>Potje verlaten?</h3>
        </div>
        <p style="margin:0;color:var(--on-variant);">Dit lopende potje wordt nog niet opgeslagen in de statistieken.</p>
        <div class="sheet-actions">
          <button class="btn-tonal" data-action="close-modal">Verder spelen</button>
          <button class="btn-filled" data-action="exit-match">Naar startscherm</button>
        </div>
      </div>
    </div>
  `;
}

function render() {
  let html = ui.screen === 'match' && ui.match ? renderMatch() : renderLobby();
  if (ui.screen === 'match' && ui.match?.finished && ui.modal !== 'confirm-exit') {
    html += renderWinnerModal();
  } else if (ui.modal === 'stats') {
    html += renderStatsModal();
  } else if (ui.modal === 'settings') {
    html += renderSettingsModal();
  } else if (ui.modal === 'input-pick') {
    html += renderInputPickModal();
  } else if (ui.modal === 'confirm-exit') {
    html += renderConfirmExitModal();
  }
  appEl.innerHTML = html;
  installPrompt?.refresh();
}

/* ---------------- Events ---------------- */

appEl.addEventListener('click', (e) => {
  if (ui.inputMenuOpen && !e.target.closest('.dd')) {
    ui.inputMenuOpen = false;
    render();
    return; // eerste tik buiten het menu sluit alleen het menu
  }
  const target = e.target.closest('button, [data-action], [data-hit]');
  if (!target || target.disabled) return;

  if (target.dataset.action === 'close-modal-backdrop' && e.target !== target) return;

  const {
    mode, mult, sector, directSector, directMult, action, removePlayer, addSaved, setTheme: themeVal,
    hit, editPlayer, inputMode, pickInput, botChoice, bestOf, totalKey, totalQuick, finishDarts,
  } = target.dataset;

  if (hit) {
    const [s, m] = hit.split(':').map(Number);
    handleThrow(s, m);
    return;
  }

  if (editPlayer !== undefined) {
    ui.editingIdx = Number(editPlayer);
    render();
    const input = document.getElementById('rename-input');
    input?.focus();
    input?.select();
    return;
  }

  if (pickInput) {
    ui.inputAsked = true;
    ui.modal = null;
    setInputMode(pickInput);
    startNewMatch();
    return;
  }

  if (bestOf) {
    ui.bestOf = Number(bestOf);
    persistPrefs();
    render();
    return;
  }

  if (botChoice) {
    ui.botEnabled = botChoice !== 'none';
    if (ui.botEnabled) ui.botPace = botChoice;
    persistPrefs();
    render();
    return;
  }

  if (inputMode) {
    setInputMode(inputMode);
    return;
  }

  if (totalKey !== undefined) {
    handleTotalKey(totalKey);
    return;
  }

  if (totalQuick !== undefined) {
    ui.totalDraft = totalQuick;
    handleTotalConfirm(Number(totalQuick));
    return;
  }

  if (finishDarts !== undefined && ui.finishPrompt) {
    submitTotal(ui.finishPrompt.total, Number(finishDarts));
    return;
  }

  if (mode) {
    ui.mode = mode;
    persistPrefs();
    render();
    return;
  }

  if (mult) {
    ui.multiplier = Number(mult);
    render();
    return;
  }

  if (sector !== undefined) {
    handleThrow(Number(sector), ui.multiplier);
    return;
  }

  if (directSector !== undefined) {
    handleThrow(Number(directSector), Number(directMult || 1));
    return;
  }

  if (removePlayer !== undefined) {
    const idx = Number(removePlayer);
    ui.roster = ui.roster.filter((_, i) => i !== idx);
    ui.editingIdx = null;
    persistPrefs();
    render();
    return;
  }

  if (addSaved) {
    const sp = store.players.find((p) => p.id === addSaved);
    if (sp && getEffectiveRoster().length < 4) {
      ui.roster = [...ui.roster, { id: sp.id, name: sp.name, isBot: false }];
      persistPrefs();
      render();
    }
    return;
  }

  if (themeVal) {
    setTheme(themeVal);
    return;
  }

  switch (action) {
    case 'toggle-cricket-bull':
      ui.cricketBull = !ui.cricketBull;
      persistPrefs();
      render();
      break;
    case 'toggle-double-out':
      ui.doubleOut = !ui.doubleOut;
      persistPrefs();
      render();
      break;
    case 'bot-fixed':
    case 'bot-adaptive':
      ui.botAdaptive = action === 'bot-adaptive';
      persistPrefs();
      render();
      break;
    case 'start-match':
      startNewMatch();
      break;
    case 'next-turn':
      handleNextTurn();
      break;
    case 'toggle-input-menu':
      ui.inputMenuOpen = !ui.inputMenuOpen;
      render();
      if (ui.inputMenuOpen) document.querySelector('.dd-item.active')?.focus();
      break;
    case 'confirm-total':
      handleTotalConfirm();
      break;
    case 'cancel-finish':
      ui.finishPrompt = null;
      render();
      break;
    case 'undo':
      handleUndo();
      break;
    case 'request-exit':
      if (!ui.match || isMatchOver(ui.match) || (ui.match.undoStack.length === 0 && ui.match.currentTurn.darts.length === 0)) {
        exitToLobby();
      } else {
        ui.modal = 'confirm-exit';
        render();
      }
      break;
    case 'exit-match':
      exitToLobby();
      break;
    case 'next-leg':
      handleNextLeg();
      break;
    case 'rematch':
      commitMatchResultIfNeeded();
      startNewMatch(getRematchStarter(ui.match));
      break;
    case 'open-stats':
      ui.modal = 'stats';
      render();
      break;
    case 'open-settings':
      ui.modal = 'settings';
      render();
      break;
    case 'close-modal':
    case 'close-modal-backdrop':
      ui.modal = null;
      render();
      break;
    case 'cycle-theme':
      cycleTheme();
      break;
    case 'toggle-wakelock':
      ui.wakeLockEnabled = !ui.wakeLockEnabled;
      if (ui.screen === 'match') wakeLock.setEnabled(ui.wakeLockEnabled);
      render();
      break;
    case 'reset-stats':
      store = {
        ...store,
        players: store.players.map((p) => ({ ...p, stats: createEmptyStats() })),
        history: [],
      };
      saveStore(store);
      ui.modal = null;
      showSnack('Statistieken gewist');
      render();
      break;
  }
});

appEl.addEventListener('input', (e) => {
  if (e.target.id === 'new-player-input') {
    ui.newPlayerDraft = e.target.value;
  } else if (e.target.dataset.action === 'bot-avg' || e.target.dataset.action === 'bot-mpr') {
    if (e.target.dataset.action === 'bot-avg') ui.botAverage = Number(e.target.value);
    else ui.botMpr = Number(e.target.value);
    const label = document.getElementById('bot-avg-label');
    if (label) label.textContent = botLevelText();
  }
});

appEl.addEventListener('submit', (e) => {
  if (e.target.dataset.action === 'rename-form') {
    e.preventDefault();
    const input = document.getElementById('rename-input');
    commitRename(Number(e.target.dataset.idx), input?.value);
    return;
  }
  if (e.target.dataset.action !== 'add-player-form') return;
  e.preventDefault();
  const name = ui.newPlayerDraft.trim();
  if (!name) return;
  if (getEffectiveRoster().length >= 4) {
    showSnack('Maximaal 4 spelers');
    return;
  }
  const { store: updated, player } = upsertSavedPlayer(store, name);
  store = updated;
  saveStore(store);
  if (player && !ui.roster.some((r) => r.name.toLowerCase() === player.name.toLowerCase())) {
    ui.roster = [...ui.roster, { id: player.id, name: player.name, isBot: false }];
    persistPrefs();
  } else {
    showSnack(`${name} doet al mee`);
  }
  ui.newPlayerDraft = '';
  render();
  // Meteen de volgende naam kunnen typen
  document.getElementById('new-player-input')?.focus();
});

// Naam bewerken: wegtikken slaat op, Escape annuleert
appEl.addEventListener('focusout', (e) => {
  if (e.target.id !== 'rename-input' || ui.editingIdx === null) return;
  // Niet opslaan als de focus naar de opslaan-knop van hetzelfde formulier gaat; die doet submit
  if (e.relatedTarget && e.target.form?.contains(e.relatedTarget)) return;
  commitRename(ui.editingIdx, e.target.value);
});

// Toetsenbord-sneltoetsen voor laptopgebruik
document.addEventListener('keydown', (e) => {
  if (ui.inputMenuOpen) {
    const items = [...document.querySelectorAll('.dd-item')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { ui.inputMenuOpen = false; render(); document.querySelector('.dd-trigger')?.focus(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); return; }
    if (e.key === 'Enter' || e.key === ' ') return; // de knop zelf handelt dit af
    return;
  }
  if (e.key === 'Escape' && ui.editingIdx !== null) {
    ui.editingIdx = null;
    render();
    return;
  }
  if (ui.screen !== 'match' || !ui.match || ui.modal) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    handleUndo();
    return;
  }
  const totalEntry = currentInputMode() === 'total'
    && !ui.match.players[ui.match.activePlayerIndex].isBot
    && ui.match.currentTurn.darts.length === 0;
  if (totalEntry) {
    if (/^\d$/.test(e.key)) handleTotalKey(e.key);
    else if (e.key === 'Backspace') handleTotalKey('back');
    else if (e.key === 'Enter') handleTotalConfirm();
    return;
  }
  if (e.key === 's' || e.key === 'S') { ui.multiplier = 1; render(); }
  else if (e.key === 'd' || e.key === 'D') { ui.multiplier = 2; render(); }
  else if (e.key === 't' || e.key === 'T') { ui.multiplier = 3; render(); }
  else if (e.key === 'Enter') { handleNextTurn(); }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Installeermelding alleen op het startscherm, nooit midden in een potje.
installPrompt = initInstallPrompt({
  canShow: () => ui.screen === 'lobby' && !ui.modal,
  onInstalled: () => showSnack('Throw to Zero is geïnstalleerd'),
});

applyTheme();
render();
