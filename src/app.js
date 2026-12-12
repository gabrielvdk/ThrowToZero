import { CRICKET_SECTORS } from './dart.js';
import { getCheckoutSuggestion } from './checkout.js';
import {
  createMatch,
  getActiveX01EffectiveScore,
  getThreeDartAverage,
  nextTurn,
  playBotTurn,
  throwDart,
  undo,
} from './engine.js';
import {
  createEmptyStats,
  loadStore,
  recordCompletedMatch,
  saveStore,
  upsertSavedPlayer,
} from './storage.js';
import { createWakeLockController } from './wake-lock.js';
import { ICONS, renderCricketMarkSvg } from './icons.js';

const X01_NUMBERS = [
  20, 19, 18, 17, 16,
  15, 14, 13, 12, 11,
  10, 9, 8, 7, 6,
  5, 4, 3, 2, 1,
];

const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15];

const THEME_LABELS = { system: 'Systeem', light: 'Licht', dark: 'Donker' };

let store = loadStore();

// Lobby-opstelling
const initialFirst = store.players[0] || { id: 'player-1', name: 'Speler 1' };
const ui = {
  screen: 'lobby', // 'lobby' | 'match'
  modal: null, // null | 'stats' | 'settings' | 'confirm-exit'
  mode: store.preferences.mode || '501',
  doubleOut: store.preferences.doubleOut ?? true,
  roster: [{ id: initialFirst.id, name: initialFirst.name, isBot: false }],
  botEnabled: false,
  botAverage: 50,
  newPlayerDraft: '',
  multiplier: 1,
  match: null,
  matchSaved: false,
  wakeLockEnabled: true,
  wakeStatus: { supported: false, active: false },
};

const appEl = document.getElementById('app');
const snackEl = document.getElementById('snackbar');
let snackTimer = null;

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
    },
  };
  saveStore(store);
}

function getEffectiveRoster() {
  const list = [...ui.roster];
  if (ui.botEnabled && list.length < 4) {
    list.push({
      id: 'dartbot',
      name: `DartBot (${ui.botAverage})`,
      isBot: true,
      botAverage: ui.botAverage,
    });
  }
  return list;
}

function startNewMatch() {
  const roster = getEffectiveRoster();
  if (!roster.length) {
    showSnack('Voeg minimaal 1 speler toe');
    return;
  }
  persistPrefs();
  ui.match = createMatch({
    mode: ui.mode,
    doubleOut: ui.doubleOut,
    players: roster,
  });
  ui.matchSaved = false;
  ui.multiplier = 1;
  ui.screen = 'match';
  ui.modal = null;
  if (ui.wakeLockEnabled) {
    wakeLock.setEnabled(true);
  }
  render();
}

function commitMatchResultIfNeeded() {
  if (ui.match?.finished && !ui.matchSaved) {
    store = recordCompletedMatch(store, ui.match);
    saveStore(store);
    ui.matchSaved = true;
  }
}

function exitToLobby() {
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

function handleNextTurn() {
  if (!ui.match || ui.match.finished) return;
  if (ui.match.currentTurn.darts.length === 0) return;

  ui.match = nextTurn(ui.match);
  ui.multiplier = 1;

  const active = ui.match.players[ui.match.activePlayerIndex];
  if (active?.isBot && !ui.match.finished) {
    ui.match = playBotTurn(ui.match);
  }
  render();
}

function handleUndo() {
  if (!ui.match || ui.match.undoStack.length === 0) return;
  ui.match = undo(ui.match);
  ui.matchSaved = false;
  ui.multiplier = 1;
  render();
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

function renderLobby() {
  const roster = getEffectiveRoster();
  const availableSaved = store.players.filter(
    (sp) => !ui.roster.some((rp) => rp.id === sp.id || rp.name.toLowerCase() === sp.name.toLowerCase())
  );
  const modeMeta = {
    '101': 'Snel potje',
    '301': 'Kort duel',
    '501': 'Klassieker',
    cricket: '20–15 + Bull',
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
          <p>Per pijl invoeren · Altijd doorstappen na Volgende</p>
        </div>
        <span class="tag orange">${roster.length === 1 ? 'Solo oefenen' : `${roster.length} spelers`}</span>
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
              <div class="group-row">
                <div class="row-main">
                  <span class="row-title">Straight In · 1 potje</span>
                  <span class="row-sub">Inclusief live checkout-suggesties vanaf 170</span>
                </div>
                <span class="tag blue">Standaard</span>
              </div>
            ` : `
              <div class="group-row">
                <div class="row-main">
                  <span class="row-title">Standaard Cricket</span>
                  <span class="row-sub">Sluit 20 t/m 15 + Bull (3×). Scoor punten zolang een tegenstander open is.</span>
                </div>
                <span class="tag blue">Standaard</span>
              </div>
            `}
          </div>
        </section>

        <section>
          <div class="section-label">Spelers (1 t/m 4)</div>
          <div class="group">
            ${ui.roster.map((p, idx) => `
              <div class="group-row">
                <div style="display:flex;align-items:center;gap:12px;">
                  <span class="roster-badge">${idx + 1}</span>
                  <div class="row-main">
                    <span class="row-title">${escapeHtml(p.name)}</span>
                    <span class="row-sub">${formatSavedSummary(p.id, p.name)}</span>
                  </div>
                </div>
                ${ui.roster.length > 1 ? `
                  <button class="icon-btn on-surface" data-remove-player="${idx}" aria-label="Verwijder ${escapeHtml(p.name)}">
                    ${ICONS.close}
                  </button>
                ` : `<span class="tag neutral">Speler 1</span>`}
              </div>
            `).join('')}

            ${ui.botEnabled && ui.roster.length < 4 ? `
              <div class="group-row">
                <div style="display:flex;align-items:center;gap:12px;">
                  <span class="roster-badge bot">B</span>
                  <div class="row-main">
                    <span class="row-title">DartBot</span>
                    <span id="bot-avg-label" class="row-sub">Richtgemiddelde ${ui.botAverage} per beurt</span>
                  </div>
                </div>
                <div class="range-wrap">
                  <input type="range" min="30" max="85" step="5" value="${ui.botAverage}" data-action="bot-avg" aria-label="DartBot gemiddelde" />
                </div>
              </div>
            ` : ''}

            ${ui.roster.length + (ui.botEnabled ? 1 : 0) < 4 ? `
              <form class="group-row add-row" data-action="add-player-form">
                <input
                  id="new-player-input"
                  type="text"
                  maxlength="24"
                  placeholder="Speler toevoegen..."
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

          <div class="section-label">Oefenen</div>
          <div class="group">
            <button
              class="group-row clickable"
              data-action="toggle-bot"
              role="switch"
              aria-checked="${ui.botEnabled}"
              ${ui.roster.length >= 4 && !ui.botEnabled ? 'disabled' : ''}
            >
              <div class="row-main">
                <span class="row-title">Speel tegen DartBot</span>
                <span class="row-sub">${ui.roster.length >= 4 && !ui.botEnabled ? 'Maximaal 4 spelers bereikt' : 'Voeg een oefen-tegenstander toe'}</span>
              </div>
              <span class="switch ${ui.botEnabled ? 'on' : ''}"></span>
            </button>
          </div>
        </section>
      </div>
    </main>

    <button class="fab-start" data-action="start-match">
      ${ICONS.play}
      <span>Start potje</span>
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

function renderX01Board(match) {
  const soloClass = match.players.length === 1 ? 'solo' : '';
  const activeIdx = match.activePlayerIndex;
  const activePlayer = match.players[activeIdx];
  const dartsLeft = Math.max(0, 3 - match.currentTurn.darts.length);

  return `
    <div class="board-pane">
      <div class="x01-cards ${soloClass}">
        ${match.players.map((p, idx) => {
          const isActive = idx === activeIdx && !match.finished;
          const displayScore = isActive ? getActiveX01EffectiveScore(match) : p.x01.score;
          const avg = getThreeDartAverage(p, match.mode, match.currentTurn, isActive);
          const lastTurn = p.x01.turns[p.x01.turns.length - 1];
          const checkout = isActive && !match.currentTurn.busted && dartsLeft > 0
            ? getCheckoutSuggestion(displayScore, dartsLeft, match.doubleOut)
            : null;

          return `
            <article class="player-card ${isActive ? 'active' : ''}">
              <div class="player-card-head">
                <div class="player-name">
                  <span>${escapeHtml(p.name)}</span>
                  ${p.isBot ? '<span class="tag neutral">Bot</span>' : ''}
                </div>
                ${isActive ? '<span class="tag orange-solid">Aan de beurt</span>' : ''}
              </div>

              <div class="player-score tabular">${displayScore}</div>

              ${checkout ? `
                <div class="checkout-box">
                  <span>Uitgooien</span>
                  <div class="checkout-route">
                    ${checkout.map((step) => `<span class="checkout-step">${step}</span>`).join('')}
                  </div>
                </div>
              ` : ''}

              <div class="player-meta tabular">
                <span>Gem: <strong>${avg.toFixed(1)}</strong></span>
                <span>Hoogste: <strong>${p.x01.highestTurn}</strong></span>
                <span>${lastTurn ? `Vorige: ${lastTurn.busted ? 'Bust' : lastTurn.points}` : 'Start'}</span>
              </div>
            </article>
          `;
        }).join('')}
      </div>

      ${match.currentTurn.busted ? `
        <div class="turn-banner bust">
          <strong>BUST! Score blijft ${activePlayer.x01.score}.</strong>
          <span>Tik op Volgende of Ongedaan maken.</span>
        </div>
      ` : activePlayer.isBot && !match.finished ? `
        <div class="turn-banner">
          <span><strong>${escapeHtml(activePlayer.name)}</strong> gooide ${match.currentTurn.darts.map((d) => d.label).join(' · ')} (${match.currentTurn.turnPoints}).</span>
          <span class="tag orange">Tik op Volgende</span>
        </div>
      ` : ''}
    </div>
  `;
}

function renderCricketBoard(match) {
  const activeIdx = match.activePlayerIndex;
  const activePlayer = match.players[activeIdx];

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
                  ${idx === activeIdx && !match.finished ? '<span class="tag orange-solid" style="margin-top:4px;">Aan de beurt</span>' : ''}
                </th>
              `).join('')}
            </tr>
          </thead>
          <tbody>
            ${CRICKET_SECTORS.map((sec) => `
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

      ${activePlayer.isBot && !match.finished ? `
        <div class="turn-banner">
          <span><strong>${escapeHtml(activePlayer.name)}</strong> gooide ${match.currentTurn.darts.map((d) => d.label).join(' · ')}.</span>
          <span class="tag orange">Tik op Volgende</span>
        </div>
      ` : ''}
    </div>
  `;
}

function renderInputPane(match) {
  const activeIdx = match.activePlayerIndex;
  const activePlayer = match.players[activeIdx];
  const nextIdx = (activeIdx + 1) % match.players.length;
  const nextPlayer = match.players[nextIdx];
  const turn = match.currentTurn;
  const inputLocked = match.finished || turn.busted || turn.darts.length >= 3 || activePlayer.isBot;
  const canNext = !match.finished && turn.darts.length >= 1;
  const prefix = ui.multiplier === 3 ? 'T' : ui.multiplier === 2 ? 'D' : '';

  const nextLabel = match.players.length === 1
    ? 'Volgende beurt'
    : `Volgende → ${nextPlayer.name}`;

  return `
    <section class="input-pane">
      <div class="dart-slots">
        ${[0, 1, 2].map((slotIdx) => {
          const dart = turn.darts[slotIdx];
          const isNext = !dart && slotIdx === turn.darts.length && !turn.busted && !match.finished;
          const isBustSlot = turn.busted && slotIdx === turn.darts.length - 1;
          return `
            <div class="dart-slot ${dart ? 'filled' : ''} ${isNext ? 'next-up' : ''} ${isBustSlot ? 'busted' : ''}">
              ${dart ? `<span>${dart.label}</span><small>${dart.points} pt</small>` : `<small>Pijl ${slotIdx + 1}</small>`}
            </div>
          `;
        }).join('')}
      </div>

      <div class="mult-bar" role="group" aria-label="Vermenigvuldiger">
        <button class="mult-btn ${ui.multiplier === 1 ? 'active' : ''}" data-mult="1" ${inputLocked ? 'disabled' : ''}>
          1× Single
        </button>
        <button class="mult-btn double ${ui.multiplier === 2 ? 'active' : ''}" data-mult="2" ${inputLocked ? 'disabled' : ''}>
          2× Double
        </button>
        <button class="mult-btn triple ${ui.multiplier === 3 ? 'active' : ''}" data-mult="3" ${inputLocked ? 'disabled' : ''}>
          3× Triple
        </button>
      </div>

      ${match.mode !== 'cricket' ? `
        <div class="num-grid-x01">
          ${X01_NUMBERS.map((n) => `
            <button class="num-btn tabular" data-sector="${n}" ${inputLocked ? 'disabled' : ''}>
              <span>${prefix}${n}</span>
              <small>${n * ui.multiplier}</small>
            </button>
          `).join('')}
        </div>
      ` : `
        <div class="num-grid-cricket">
          ${CRICKET_NUMBERS.map((n) => `
            <button class="num-btn tabular" data-sector="${n}" ${inputLocked ? 'disabled' : ''}>
              <span>${prefix}${n}</span>
              <small>${ui.multiplier} mark${ui.multiplier > 1 ? 's' : ''}</small>
            </button>
          `).join('')}
        </div>
      `}

      <div class="special-row">
        <button class="num-btn" data-direct-sector="25" data-direct-mult="1" ${inputLocked ? 'disabled' : ''}>
          <span>Bull</span>
          <small>25</small>
        </button>
        <button class="num-btn" data-direct-sector="25" data-direct-mult="2" ${inputLocked ? 'disabled' : ''}>
          <span>DBull</span>
          <small>50</small>
        </button>
        <button class="num-btn miss" data-direct-sector="0" data-direct-mult="1" ${inputLocked ? 'disabled' : ''}>
          <span>Mis</span>
          <small>0</small>
        </button>
      </div>

      <button class="next-btn" data-action="next-turn" ${canNext ? '' : 'disabled'}>
        <span>${escapeHtml(nextLabel)}</span>
        ${ICONS.next}
      </button>
    </section>
  `;
}

function renderMatch() {
  const match = ui.match;
  const modeLabel = match.mode === 'cricket'
    ? 'Cricket'
    : `${match.mode} · ${match.doubleOut ? 'Double Out' : 'Straight Out'}`;

  return `
    <div class="match-shell">
      <header class="match-bar">
        <div class="match-bar-left">
          <button class="pill-btn" data-action="request-exit">
            ${ICONS.back}
            <span>Terug</span>
          </button>
          <span class="tag blue">${modeLabel}</span>
          <span class="tag neutral tabular">Ronde ${match.round}</span>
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

  return `
    <div class="backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Uitslag">
        <div class="sheet-head">
          <h3>${escapeHtml(winner.name)} wint!</h3>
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
                <span class="tag ${idx === match.winnerIndex ? 'orange-solid' : 'neutral'}">
                  ${idx === match.winnerIndex ? 'Winnaar' : isX01 ? `${p.x01.score} over` : `${p.cricket.score} pt`}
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
          <button class="btn-tonal" data-action="exit-match">Terug naar start</button>
          <button class="btn-filled" data-action="rematch">Opnieuw spelen</button>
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
                <span class="row-title">${h.mode === 'cricket' ? 'Cricket' : h.mode} — ${escapeHtml(h.winnerName)} won</span>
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
  if (ui.screen === 'match' && ui.match?.finished) {
    html += renderWinnerModal();
  } else if (ui.modal === 'stats') {
    html += renderStatsModal();
  } else if (ui.modal === 'settings') {
    html += renderSettingsModal();
  } else if (ui.modal === 'confirm-exit') {
    html += renderConfirmExitModal();
  }
  appEl.innerHTML = html;
}

/* ---------------- Events ---------------- */

appEl.addEventListener('click', (e) => {
  const target = e.target.closest('button, [data-action]');
  if (!target) return;

  if (target.dataset.action === 'close-modal-backdrop' && e.target !== target) return;

  const { mode, mult, sector, directSector, directMult, action, removePlayer, addSaved, setTheme: themeVal } = target.dataset;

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
    render();
    return;
  }

  if (addSaved) {
    const sp = store.players.find((p) => p.id === addSaved);
    if (sp && getEffectiveRoster().length < 4) {
      ui.roster = [...ui.roster, { id: sp.id, name: sp.name, isBot: false }];
      render();
    }
    return;
  }

  if (themeVal) {
    setTheme(themeVal);
    return;
  }

  switch (action) {
    case 'toggle-double-out':
      ui.doubleOut = !ui.doubleOut;
      persistPrefs();
      render();
      break;
    case 'toggle-bot':
      if (ui.roster.length < 4 || ui.botEnabled) {
        ui.botEnabled = !ui.botEnabled;
        render();
      }
      break;
    case 'start-match':
      startNewMatch();
      break;
    case 'next-turn':
      handleNextTurn();
      break;
    case 'undo':
      handleUndo();
      break;
    case 'request-exit':
      if (!ui.match || ui.match.finished || (ui.match.undoStack.length === 0 && ui.match.currentTurn.darts.length === 0)) {
        exitToLobby();
      } else {
        ui.modal = 'confirm-exit';
        render();
      }
      break;
    case 'exit-match':
      exitToLobby();
      break;
    case 'rematch':
      commitMatchResultIfNeeded();
      startNewMatch();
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
  } else if (e.target.dataset.action === 'bot-avg') {
    ui.botAverage = Number(e.target.value);
    const label = document.getElementById('bot-avg-label');
    if (label) label.textContent = `Richtgemiddelde ${ui.botAverage} per beurt`;
  }
});

appEl.addEventListener('submit', (e) => {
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
  } else {
    showSnack(`${name} doet al mee`);
  }
  ui.newPlayerDraft = '';
  render();
});

// Toetsenbord-sneltoetsen voor laptopgebruik
document.addEventListener('keydown', (e) => {
  if (ui.screen !== 'match' || !ui.match || ui.modal) return;
  if (e.key === 's' || e.key === 'S') { ui.multiplier = 1; render(); }
  else if (e.key === 'd' || e.key === 'D') { ui.multiplier = 2; render(); }
  else if (e.key === 't' || e.key === 'T') { ui.multiplier = 3; render(); }
  else if (e.key === 'Enter') { handleNextTurn(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    handleUndo();
  }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

applyTheme();
render();
