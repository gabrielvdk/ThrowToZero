/**
 * Invoervarianten voor de pijlen en de live preview ("wat blijft er over na deze pijl").
 * Alle functies geven HTML terug; de klik-afhandeling zit in app.js (data-hit="sector:mult").
 */
import { CRICKET_SECTORS, createDart } from './dart.js';
import { applyX01Dart } from './x01.js';
import { getCheckoutSuggestion } from './checkout.js';

export const INPUT_MODES = {
  rows: { label: 'Eén tik', short: 'Eén tik', sub: 'S, D en T naast elk nummer' },
  pad: { label: 'Klassiek', short: 'Klassiek', sub: 'Kies S/D/T, dan het nummer' },
  board: { label: 'Dartbord', short: 'Bord', sub: 'Tik waar de pijl zit' },
  total: { label: 'Beurttotaal', short: 'Totaal', sub: 'Tik de score van de beurt' },
};

export function availableInputModes(gameMode) {
  return gameMode === 'cricket' ? ['rows', 'pad', 'board'] : ['rows', 'pad', 'board', 'total'];
}

/** Beurttotaal bestaat niet bij Cricket; dan valt de invoer terug op Eén tik. */
export function effectiveInputMode(pref, gameMode) {
  return availableInputModes(gameMode).includes(pref) ? pref : 'rows';
}

const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const X01_NUMBERS = [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15];

/** 'T20' -> { sector: 20, mult: 3 } */
export function parseDartLabel(label) {
  if (!label) return null;
  if (label === 'DBull') return { sector: 25, mult: 2 };
  if (label === 'Bull') return { sector: 25, mult: 1 };
  const m = /^([TD]?)(\d+)$/.exec(label);
  if (!m) return null;
  return { sector: Number(m[2]), mult: m[1] === 'T' ? 3 : m[1] === 'D' ? 2 : 1 };
}

/**
 * Uitgooi-informatie voor een speler:
 * - now: route met de pijlen die nog over zijn in deze beurt
 * - next: deze beurt lukt het niet (meer), maar volgende beurt wel
 * - later: een andere speler die op een finish staat
 */
export function getCheckoutInfo(match, idx) {
  if (match.mode === 'cricket' || match.finished) return null;
  const p = match.players[idx];
  const isActive = idx === match.activePlayerIndex;
  const turn = match.currentTurn;

  if (!isActive) {
    const route = getCheckoutSuggestion(p.x01.score, 3, match.doubleOut);
    return route ? { kind: 'later', route } : null;
  }
  if (turn.busted) {
    const route = getCheckoutSuggestion(p.x01.score, 3, match.doubleOut);
    return route ? { kind: 'next', route } : null;
  }
  const score = p.x01.score - turn.darts.reduce((s, d) => s + d.points, 0);
  const left = 3 - turn.darts.length;
  if (left > 0) {
    const route = getCheckoutSuggestion(score, left, match.doubleOut);
    if (route) return { kind: 'now', route };
  }
  const route = getCheckoutSuggestion(score, 3, match.doubleOut);
  return route ? { kind: 'next', route } : null;
}

/** De eerstvolgende pijl uit de route van deze beurt, om op het invoerpaneel op te lichten. */
export function getHintDart(match) {
  const info = getCheckoutInfo(match, match.activePlayerIndex);
  if (!info || info.kind !== 'now') return null;
  return parseDartLabel(info.route[0]);
}

/**
 * Wat gebeurt er als deze pijl gegooid wordt? Geeft { text, cls } voor onder de knop.
 */
export function previewDart(match, sector, mult) {
  const player = match.players[match.activePlayerIndex];
  const dart = createDart(sector, mult);

  if (match.mode !== 'cricket') {
    if (match.currentTurn.darts.length >= 3 || match.currentTurn.busted) return { text: '', cls: '' };
    const res = applyX01Dart(player.x01.score, match.currentTurn.darts, dart, match.doubleOut);
    if (res.won) return { text: 'Uit!', cls: 'win' };
    if (res.busted) return { text: 'Bust', cls: 'bust' };
    const left = 3 - res.turnDarts.length;
    const canFinish = left > 0 && getCheckoutSuggestion(res.effectiveScore, left, match.doubleOut);
    return { text: `${res.effectiveScore}`, cls: canFinish ? 'out' : '' };
  }

  if (!(sector in player.cricket.marks)) return { text: '—', cls: '' };
  const prev = player.cricket.marks[sector];
  const needed = Math.max(0, 3 - prev);
  const overflow = mult - Math.min(mult, needed);
  const opponentsOpen = match.players.some(
    (p, i) => i !== match.activePlayerIndex && p.cricket.marks[sector] < 3
  );
  const points = overflow > 0 && opponentsOpen && match.players.length > 1 ? overflow * sector : 0;
  if (needed > 0 && mult >= needed) return { text: points ? `Dicht +${points}` : 'Dicht', cls: 'out' };
  if (needed > 0) return { text: `${prev + mult}/3`, cls: '' };
  return points ? { text: `+${points}`, cls: 'out' } : { text: '0', cls: 'dead' };
}

function hitAttrs(sector, mult, locked) {
  return `data-hit="${sector}:${mult}" ${locked ? 'disabled' : ''}`;
}

function isHint(hint, sector, mult) {
  return hint && hint.sector === sector && (mult === undefined || hint.mult === mult);
}

function previewSmall(match, sector, mult, locked) {
  if (locked) return '';
  const pv = previewDart(match, sector, mult);
  return pv.text ? `<small class="pv ${pv.cls}">${match.mode === 'cricket' ? pv.text : `→ ${pv.text}`}</small>` : '';
}

function specialRow(match, locked, hint) {
  return `
    <div class="special-row">
      <button class="num-btn ${isHint(hint, 25, 1) ? 'hint' : ''}" ${hitAttrs(25, 1, locked)}>
        <span>Bull</span>${previewSmall(match, 25, 1, locked)}
      </button>
      <button class="num-btn ${isHint(hint, 25, 2) ? 'hint' : ''}" ${hitAttrs(25, 2, locked)}>
        <span>DBull</span>${previewSmall(match, 25, 2, locked)}
      </button>
      <button class="num-btn miss" ${hitAttrs(0, 1, locked)}>
        <span>Mis</span><small>0</small>
      </button>
    </div>
  `;
}

/* ---------- Klassiek: vermenigvuldiger kiezen, dan nummer ---------- */

export function renderPadInput(match, { locked, multiplier, hint }) {
  const prefix = multiplier === 3 ? 'T' : multiplier === 2 ? 'D' : '';
  const numbers = match.mode === 'cricket' ? CRICKET_NUMBERS : X01_NUMBERS;
  const gridClass = match.mode === 'cricket' ? 'num-grid-cricket' : 'num-grid-x01';
  return `
    <div class="mult-bar" role="group" aria-label="Vermenigvuldiger">
      ${[1, 2, 3].map((m) => `
        <button class="mult-btn ${m === 2 ? 'double' : m === 3 ? 'triple' : ''} ${multiplier === m ? 'active' : ''} ${hint && hint.sector !== 25 && hint.mult === m && multiplier !== m ? 'hint' : ''}" data-mult="${m}" ${locked ? 'disabled' : ''}>
          ${m}× ${m === 1 ? 'Single' : m === 2 ? 'Double' : 'Triple'}
        </button>
      `).join('')}
    </div>
    <div class="${gridClass}">
      ${numbers.map((n) => `
        <button class="num-btn tabular ${isHint(hint, n, multiplier) ? 'hint' : isHint(hint, n) ? 'hint-soft' : ''}" ${hitAttrs(n, multiplier, locked)}>
          <span>${prefix}${n}</span>
          ${previewSmall(match, n, multiplier, locked)}
        </button>
      `).join('')}
    </div>
    ${specialRow(match, locked, hint)}
  `;
}

/* ---------- Eén tik: S / D / T naast elk nummer ---------- */

export function renderRowsInput(match, { locked, hint }) {
  const cricket = match.mode === 'cricket';
  const numbers = cricket ? CRICKET_NUMBERS : X01_NUMBERS;
  const cell = (n, m) => {
    const label = m === 3 ? `T${n}` : m === 2 ? `D${n}` : `${n}`;
    return `
      <button class="seg-btn m${m} ${isHint(hint, n, m) ? 'hint' : ''}" ${hitAttrs(n, m, locked)} aria-label="${label}">
        <span>${cricket ? `${m}×` : label}</span>
        ${previewSmall(match, n, m, locked)}
      </button>
    `;
  };
  return `
    <div class="rows-input ${cricket ? 'cricket' : 'x01'}">
      ${numbers.map((n) => `
        <div class="seg-row">
          <span class="seg-num tabular">${n}</span>
          ${cell(n, 1)}${cell(n, 2)}${cell(n, 3)}
        </div>
      `).join('')}
    </div>
    ${specialRow(match, locked, hint)}
  `;
}

/* ---------- Dartbord: tik het vak waar de pijl zit ---------- */

// Straal (viewBox-eenheden). Ringen zijn breder dan op een echt bord, zodat je ze op een tablet raakt.
const R = { bull: 7, outerBull: 15, triple: [55, 67], double: [86, 100], label: 110 };

function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return [+(r * Math.cos(a)).toFixed(2), +(r * Math.sin(a)).toFixed(2)];
}

function ringSegment(r1, r2, a1, a2) {
  const [x1, y1] = polar(r2, a1);
  const [x2, y2] = polar(r2, a2);
  const [x3, y3] = polar(r1, a2);
  const [x4, y4] = polar(r1, a1);
  return `M${x1} ${y1}A${r2} ${r2} 0 0 1 ${x2} ${y2}L${x3} ${y3}A${r1} ${r1} 0 0 0 ${x4} ${y4}Z`;
}

export function renderBoardInput(match, { locked, hint }) {
  const cricket = match.mode === 'cricket';
  const parts = [];
  const hinted = []; // als laatste getekend, anders valt de rand half achter de buurvakken
  BOARD_ORDER.forEach((n, i) => {
    const mid = -90 + i * 18;
    const a1 = mid - 9;
    const a2 = mid + 9;
    const tone = i % 2 === 0 ? 'a' : 'b';
    const dim = cricket && !CRICKET_NUMBERS.includes(n) ? 'dim' : '';
    const seg = (r1, r2, m, kind) => `
      <path class="bd-seg ${kind} ${tone} ${dim} ${isHint(hint, n, m) ? 'hint' : ''}" d="${ringSegment(r1, r2, a1, a2)}" data-hit="${n}:${m}">
        <title>${m === 3 ? 'T' : m === 2 ? 'D' : ''}${n}</title>
      </path>`;
    const add = (r1, r2, m, kind) => (isHint(hint, n, m) ? hinted : parts).push(seg(r1, r2, m, kind));
    add(R.outerBull, R.triple[0], 1, 'single');
    add(R.triple[0], R.triple[1], 3, 'ring');
    add(R.triple[1], R.double[0], 1, 'single');
    add(R.double[0], R.double[1], 2, 'ring');
    const [lx, ly] = polar(R.label, mid);
    parts.push(`<text class="bd-num ${dim}" x="${lx}" y="${ly}">${n}</text>`);
  });

  return `
    <div class="board-input ${locked ? 'locked' : ''}">
      <svg viewBox="-122 -122 244 244" role="group" aria-label="Dartbord">
        <circle class="bd-miss" r="122" data-hit="0:1"><title>Mis</title></circle>
        ${parts.join('')}${hinted.join('')}
        <circle class="bd-seg outer-bull ${isHint(hint, 25, 1) ? 'hint' : ''}" r="${R.outerBull}" data-hit="25:1"><title>Bull</title></circle>
        <circle class="bd-seg bull ${isHint(hint, 25, 2) ? 'hint' : ''}" r="${R.bull}" data-hit="25:2"><title>DBull</title></circle>
      </svg>
    </div>
    <div class="special-row two">
      <button class="num-btn miss" ${hitAttrs(0, 1, locked)}><span>Mis</span><small>naast het bord</small></button>
      <button class="num-btn ${isHint(hint, 25, 2) ? 'hint' : ''}" ${hitAttrs(25, 2, locked)}><span>DBull</span><small>50</small></button>
    </div>
  `;
}

/* ---------- Beurttotaal: de score van de hele beurt intikken ---------- */

const QUICK_TOTALS = [26, 41, 45, 60, 81, 85, 100, 140, 180];

export function renderTotalInput(match, { locked, draft, finishPrompt, waitingFor = '' }) {
  const player = match.players[match.activePlayerIndex];
  const turn = match.currentTurn;
  const entered = turn.darts.length > 0;
  const value = entered ? turn.turnPoints : draft === '' ? null : Number(draft);
  const rest = value === null ? null : player.x01.score - value;

  let status = '<span class="muted">Tik de score van deze beurt</span>';
  if (waitingFor) status = `<span class="muted">${waitingFor} gooit…</span>`;
  else if (entered && turn.busted) status = `<span class="bad">Bust, score blijft ${player.x01.score}</span>`;
  else if (rest !== null && (rest < 0 || (match.doubleOut && rest === 1))) status = '<span class="bad">Bust</span>';
  else if (rest === 0) status = getCheckoutSuggestion(value, 3, match.doubleOut) ? '<span class="good">Uitgegooid!</span>' : '<span class="bad">Kan niet uit</span>';
  else if (rest !== null) {
    const route = getCheckoutSuggestion(rest, 3, match.doubleOut);
    status = `<span>Rest <strong class="tabular">${rest}</strong></span>${route ? `<span class="route">${route.map((s) => `<span class="checkout-step">${s}</span>`).join('')}</span>` : ''}`;
  }

  if (finishPrompt) {
    const options = [1, 2, 3].filter((n) => getCheckoutSuggestion(finishPrompt.total, n, match.doubleOut));
    return `
      <div class="total-display">
        <div class="total-value tabular">${finishPrompt.total}</div>
        <div class="total-status"><span class="good">Uitgegooid! Met de hoeveelste pijl?</span></div>
      </div>
      <div class="finish-pick">
        ${options.map((n) => `<button class="num-btn" data-finish-darts="${n}"><span>${n}e pijl</span></button>`).join('')}
        <button class="num-btn miss" data-action="cancel-finish"><span>Terug</span></button>
      </div>
    `;
  }

  return `
    <div class="total-display">
      <div class="total-value tabular ${value === null ? 'empty' : ''}">${value ?? 0}</div>
      <div class="total-status">${status}</div>
    </div>
    <div class="quick-totals">
      ${QUICK_TOTALS.map((t) => `<button class="chip-btn tabular" data-total-quick="${t}" ${locked || entered ? 'disabled' : ''}>${t}</button>`).join('')}
    </div>
    <div class="total-pad">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<button class="num-btn tabular" data-total-key="${d}" ${locked || entered ? 'disabled' : ''}><span>${d}</span></button>`).join('')}
      <button class="num-btn miss" data-total-key="back" ${locked || entered ? 'disabled' : ''}><span>⌫</span></button>
      <button class="num-btn tabular" data-total-key="0" ${locked || entered ? 'disabled' : ''}><span>0</span></button>
      <button class="num-btn" data-total-quick="${player.x01.score}" ${locked || entered || player.x01.score > 170 ? 'disabled' : ''}><span>Uit</span><small>${player.x01.score}</small></button>
    </div>
  `;
}
