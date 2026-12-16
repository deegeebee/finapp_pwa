// ── localStorage-Keys ──────────────────────────────────────────────────────
// Alle Keys tragen das Präfix 'finapp:', weil sich alle Apps unter
// deegeebee.github.io denselben localStorage teilen (Scope = Origin, nicht Pfad).
const KEY_PREFIX   = 'finapp:';
const KEY          = KEY_PREFIX + 'expenses_v1';
const KEY_EXPORTED = KEY_PREFIX + 'exported_months';
const KEY_THEME    = KEY_PREFIX + 'theme';
const KEY_BUDGET   = KEY_PREFIX + 'budget_monthly';
const KEY_INCOME   = KEY_PREFIX + 'income_v1';       // { 'YYYY-MM': amount }
const KEY_FIXED    = KEY_PREFIX + 'fixed_costs_v1';  // alt: [{ id, name, amount, validFrom, endMonth }] – nur noch Quelle der Umstellung
const KEY_FIXED_V2 = KEY_PREFIX + 'fixed_items_v2';  // [{ id, name, category, interval, endMonth, versions: [{ from, amount }] }]
const KEY_MIGRATED = KEY_PREFIX + 'migrated_v1';
const KEY_LAST_BACKUP = KEY_PREFIX + 'last_backup';

// ── Einmalige Migration der alten, ungepräfixten Keys ──────────────────────
// Alte Werte werden nur übernommen, wenn sie nach Daten dieser App aussehen
// (andere PWAs auf derselben Origin könnten die Keys überschrieben haben)
// und der neue Key noch leer ist. Die alten Keys bleiben unangetastet, da sie
// auch einer anderen App gehören könnten.
(function migrateLegacyKeys() {
  try {
    // Nach dem Verschlüsseln nie wieder unverschlüsselte Altdaten übernehmen.
    if (localStorage.getItem(KEY_MIGRATED) || localStorage.getItem(KEY_PREFIX + 'vault_v1')) return;

    const isMonth   = v => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);
    const isObj     = v => v !== null && typeof v === 'object' && !Array.isArray(v);
    const isPosNum  = v => Number.isFinite(parseFloat(v)) && parseFloat(v) > 0;
    const parseJson = raw => { try { return JSON.parse(raw); } catch { return undefined; } };

    const legacy = [
      { from: 'expenses_v1', to: KEY, valid: raw => {
          const v = parseJson(raw);
          return Array.isArray(v) && v.every(e => isObj(e) && 'id' in e && typeof e.date === 'string' && Number.isFinite(Number(e.price)));
        } },
      { from: 'exported_months', to: KEY_EXPORTED, valid: raw => {
          const v = parseJson(raw);
          return Array.isArray(v) && v.every(isMonth);
        } },
      { from: 'theme', to: KEY_THEME, valid: raw => raw === 'dark' || raw === 'light' },
      { from: 'budget_monthly', to: KEY_BUDGET, valid: raw => isPosNum(raw) },
      { from: 'income_v1', to: KEY_INCOME, valid: raw => {
          const v = parseJson(raw);
          return isObj(v) && Object.entries(v).every(([k, val]) => isMonth(k) && Number.isFinite(parseFloat(val)));
        } },
      { from: 'fixed_costs_v1', to: KEY_FIXED, valid: raw => {
          const v = parseJson(raw);
          return Array.isArray(v) && v.every(f => isObj(f) && 'id' in f && typeof f.name === 'string' && Number.isFinite(Number(f.amount)));
        } },
    ];

    for (const { from, to, valid } of legacy) {
      const raw = localStorage.getItem(from);
      if (raw === null || localStorage.getItem(to) !== null) continue;
      if (valid(raw)) localStorage.setItem(to, raw);
      else console.warn(`[finapp] Alter Key "${from}" sieht nicht nach Daten dieser App aus – nicht übernommen.`);
    }

    localStorage.setItem(KEY_MIGRATED, new Date().toISOString());
  } catch (err) {
    console.error('[finapp] Migration der localStorage-Keys fehlgeschlagen:', err);
  }
})();

// ── Version ────────────────────────────────────────────────────────────────
const APP_VERSION = 'built: 2026-12-16T18:30:00Z';

// ── Hilfsfunktionen ────────────────────────────────────────────────────────

function toDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 'YYYY-MM-DD' als lokales Datum lesen. new Date('YYYY-MM-DD') liest UTC-Mitternacht,
 * was westlich von UTC auf den Vortag (und am Monatsersten in den Vormonat) fällt.
 */
function parseDay(str) {
  const [y, m, d] = String(str).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toMonthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-');
  return new Date(Number(y), Number(m) - 1, 1)
    .toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtEur(val) {
  return Number(val).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

// ── Hinweis-Leiste (Toast) ─────────────────────────────────────────────────
// Ersetzt blockierende alert()-Popups. Mit actionLabel/onAction wird ein Button
// (z.B. „Rückgängig“) angezeigt; dann bleibt der Hinweis etwas länger stehen.

let toastTimer = null;

function toast(message, { error = false, actionLabel, onAction, duration } = {}) {
  const el     = document.getElementById('toast');
  const btn    = document.getElementById('toastAction');
  document.getElementById('toastMsg').textContent = message;
  el.classList.toggle('error', error);
  if (actionLabel && onAction) {
    btn.textContent = actionLabel;
    btn.hidden = false;
    btn.onclick = () => { hideToast(); onAction(); };
  } else {
    btn.hidden = true;
    btn.onclick = null;
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, duration || (actionLabel ? 8000 : error ? 4000 : 2500));
}

function hideToast() {
  clearTimeout(toastTimer);
  document.getElementById('toast').hidden = true;
}

// ── Schnappschüsse für „Rückgängig“ ────────────────────────────────────────

function snapshotKeys(keys) {
  const snap = {};
  keys.forEach(k => { snap[k] = store.getItem(k); });
  return snap;
}

function restoreSnapshot(snap) {
  Object.entries(snap).forEach(([k, v]) => {
    if (v === null) store.removeItem(k);
    else store.setItem(k, v);
  });
  renderAll();
}

/** Alle Ansichten neu zeichnen, z.B. nach Rückgängig oder Wiederherstellen. */
function renderAll() {
  renderMonthSummary();
  renderList();
  renderFixedList();
  updateExportPreview();
  renderLastBackup();
  if (currentTab === 'analyse') renderAnalyse();
}

// ── Speicher-Helfer (store = verschlüsselter Tresor, siehe vault.js) ────────────────────────────────────────────────

function loadEntries() {
  try { return JSON.parse(store.getItem(KEY) || '[]'); }
  catch { return []; }
}
function saveEntries(arr) {
  store.setItem(KEY, JSON.stringify(arr));
}

function loadBudget() {
  const v = parseFloat(store.getItem(KEY_BUDGET));
  return Number.isFinite(v) && v > 0 ? v : null;
}
function saveBudget(val) {
  if (val === null) store.removeItem(KEY_BUDGET);
  else store.setItem(KEY_BUDGET, String(val));
}

function loadIncomeMap() {
  try { return JSON.parse(store.getItem(KEY_INCOME) || '{}'); }
  catch { return {}; }
}
function saveIncomeMap(map) {
  store.setItem(KEY_INCOME, JSON.stringify(map));
}
function getIncomeForMonth(monthKey) {
  const map = loadIncomeMap();
  const v = parseFloat(map[monthKey]);
  return Number.isFinite(v) && v > 0 ? v : null;
}
function setIncomeForMonth(monthKey, val) {
  const map = loadIncomeMap();
  if (val === null) delete map[monthKey];
  else map[monthKey] = val;
  saveIncomeMap(map);
}

// ── Fixkosten / wiederkehrende Zahlungen ───────────────────────────────────
// Jede Zahlung ist EIN Eintrag mit einer Preisliste (versions), aufsteigend
// nach Monat sortiert. Eine Preisänderung fügt nur eine Version hinzu, daher
// ändern sich frühere Monate nie. endMonth gilt für die ganze Zahlung: erster
// Monat, in dem sie nicht mehr gezählt wird. from '' = „seit Beginn“.

function sortVersions(item) {
  item.versions.sort((a, b) => (a.from || '').localeCompare(b.from || ''));
  return item;
}

/**
 * Wandelt das alte Format (ein Eintrag pro Name und Preis) in das neue um.
 * Ergebnis je Monat bleibt gleich, bis auf einen Fehler des alten Formats:
 * Wurde nur der neueste Preis gekündigt, zählte danach wieder der alte Preis.
 */
function migrateFixedV1(list) {
  if (!Array.isArray(list)) return [];
  const groups = new Map();
  list.forEach(f => {
    if (!f || typeof f.name !== 'string' || !Number.isFinite(Number(f.amount))) return;
    if (!groups.has(f.name)) groups.set(f.name, []);
    groups.get(f.name).push(f);
  });

  const usedIds = new Set();
  return [...groups.values()].map(g => {
    g.sort((a, b) => (a.validFrom || '').localeCompare(b.validFrom || '') || Number(a.id) - Number(b.id));
    const last = g[g.length - 1];
    const versions = [];
    const setVersion = (from, amount) => {
      const v = versions.find(x => x.from === from);
      if (v) v.amount = amount; else versions.push({ from, amount });
    };
    g.forEach(f => setVersion(f.validFrom || '', Number(f.amount)));

    // Ältere Preise mit eigenem Enddatum vor dem nächsten Preis: Lücke als 0 € übernehmen
    g.forEach((f, idx) => {
      if (f === last || !f.endMonth) return;
      const from     = f.validFrom || '';
      const nextFrom = g.slice(idx + 1).map(x => x.validFrom || '').find(x => x > from);
      if (nextFrom && nextFrom <= f.endMonth) return;
      if (!versions.some(v => v.from === f.endMonth)) versions.push({ from: f.endMonth, amount: 0 });
    });

    let id = Number(g[0].id);
    if (!Number.isFinite(id) || usedIds.has(id)) id = Date.now() + usedIds.size;
    usedIds.add(id);
    return sortVersions({
      id,
      name: g[0].name,
      category: last.category || 'Muss',
      interval: 'monthly',
      endMonth: last.endMonth || null,
      versions,
    });
  });
}

function loadFixedItems() {
  const raw = store.getItem(KEY_FIXED_V2);
  if (raw !== null) {
    try { return JSON.parse(raw); } catch { return []; }
  }
  // Einmalige Umstellung (auch nach dem Laden einer alten Sicherung).
  // Der alte Key bleibt als Sicherheitskopie unangetastet.
  const legacy = store.getItem(KEY_FIXED);
  if (legacy === null) return [];
  let items = [];
  try { items = migrateFixedV1(JSON.parse(legacy)); } catch { items = []; }
  saveFixedItems(items);
  return items;
}
function saveFixedItems(items) {
  store.setItem(KEY_FIXED_V2, JSON.stringify(items));
}

/** Gültige Preisversion einer Zahlung im Monat, oder null. */
function versionForMonth(item, monthKey) {
  if (item.endMonth && item.endMonth <= monthKey) return null;
  let cur = null;
  item.versions.forEach(v => { if ((v.from || '0000-00') <= monthKey) cur = v; });
  return cur;
}

/**
 * Fixkosten eines Monats (YYYY-MM) als flache Liste für Summen und Export:
 * [{ id, name, category, amount, validFrom, endMonth }]
 */
function getFixedCostsForMonth(monthKey) {
  return loadFixedItems().map(it => {
    const v = versionForMonth(it, monthKey);
    if (!v || !(Number(v.amount) > 0)) return null;
    return { id: it.id, name: it.name, category: it.category || 'Muss',
             amount: Number(v.amount), validFrom: v.from, endMonth: it.endMonth };
  }).filter(Boolean);
}

// Für den CSV-Export identisch: Monate vor dem Ende enthalten die Zahlung weiterhin.
const getFixedCostsForMonthExport = getFixedCostsForMonth;

function getFixedTotal(monthKey) {
  const mk = monthKey || toMonthKey(new Date());
  return getFixedCostsForMonth(mk).reduce((s, f) => s + Number(f.amount), 0);
}

// ── Theme ──────────────────────────────────────────────────────────────────

function applyTheme(theme) {
  document.body.classList.remove('dark', 'light');
  document.body.classList.add(theme);
  document.getElementById('themeBtn').textContent = theme === 'dark' ? '☀️' : '🌙';
  store.setItem(KEY_THEME, theme);
}

function initTheme() {
  const saved = store.getItem(KEY_THEME);
  if (saved) {
    applyTheme(saved);
  } else {
    applyTheme(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
}

document.getElementById('themeBtn').addEventListener('click', () => {
  applyTheme(document.body.classList.contains('dark') ? 'light' : 'dark');
  if (currentTab === 'analyse') renderAnalyse();  // Donut-Fugen an neue Farbe anpassen
});

// ── Tab-Navigation ─────────────────────────────────────────────────────────

const TAB_TITLES = {
  erfassen:      'Erfassen',
  eintraege:     'Einträge',
  analyse:       'Analyse',
  einstellungen: 'Einstellungen',
};

let currentTab = 'erfassen';

function switchTab(name) {
  currentTab = name;
  document.querySelectorAll('.tab-section').forEach(s => {
    s.classList.toggle('hidden', s.id !== `tab-${name}`);
  });
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === name);
  });
  document.getElementById('topbarTitle').textContent = TAB_TITLES[name] || '';

  // Re-render on switch
  if (name === 'erfassen')      renderMonthSummary();
  if (name === 'eintraege')     renderList();
  if (name === 'analyse')       renderAnalyse();
  if (name === 'einstellungen') renderFixedList();
}

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// ── Monatsübersicht (Tab Erfassen) ─────────────────────────────────────────

const CAT_COLORS = { Muss: '#3B6D11', Soll: '#BA7517', Kann: '#993C1D' };

function renderMonthSummary() {
  const now      = new Date();
  const monthKey = toMonthKey(now);
  const entries  = loadEntries().filter(e => toMonthKey(parseDay(e.date)) === monthKey);
  const varSum   = entries.reduce((s, e) => s + Number(e.price), 0);
  const fixSum   = getFixedTotal(monthKey);
  const totalOut = varSum + fixSum;
  const income   = getIncomeForMonth(monthKey);
  const savings  = income !== null ? income - totalOut : null;
  const budget   = loadBudget();

  // Category breakdown
  const byCat = { Muss: 0, Soll: 0, Kann: 0 };
  entries.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.price); });

  // ── Variable Ausgaben: Hauptzeile ──
  document.getElementById('sumMonthLabel').textContent = monthLabel(monthKey);
  document.getElementById('sumVarAmount').textContent = fmtEur(varSum);

  // Budget-Status
  const budgetStatusEl = document.getElementById('budgetStatus');
  if (budget !== null) {
    const pct = Math.min((varSum / budget) * 100, 100);
    const color = varSum > budget ? '#A32D2D' : pct >= 80 ? '#BA7517' : '#0F6E56';
    const budgetFmt = Number.isInteger(budget) ? budget + ' €' : fmtEur(budget);
    budgetStatusEl.textContent = Math.round(pct) + ' % von ' + budgetFmt;
    budgetStatusEl.style.color = color;
    budgetStatusEl.hidden = false;
  } else {
    budgetStatusEl.hidden = true;
  }

  // Segmentierter Balken (Muss / Soll / Kann)
  // Rest-Segment ist via CSS flex:1 immer sichtbar wenn Segmente < 100%
  const segBar = document.getElementById('segBar');
  const ref = budget || varSum || 1;
  segBar.innerHTML = Object.entries(byCat).map(([cat, amt]) => {
    if (amt <= 0) return '';
    const w = Math.min((amt / ref) * 100, 100).toFixed(1);
    return '<div class="seg-piece" style="width:' + w + '%;background:' + CAT_COLORS[cat] + '" title="' + cat + ': ' + fmtEur(amt) + '"></div>';
  }).join('');

  // Kategorie-Labels — immer alle drei anzeigen, auch wenn 0 €
  document.getElementById('segLabels').innerHTML = Object.entries(CAT_COLORS)
    .map(([cat, color]) =>
      '<span class="seg-lbl-item"><span class="seg-dot" style="background:' + color + '"></span>' +
      cat + ' ' + fmtEur(byCat[cat] || 0) + '</span>'
    ).join('');

  // ── Sekundäre Kacheln ──
  document.getElementById('sumFixed').textContent = fmtEur(fixSum);

  const incEl = document.getElementById('sumIncome');
  incEl.textContent = income !== null ? fmtEur(income) : '—';

  const savEl = document.getElementById('sumSavings');
  if (savings !== null) {
    const pctSav = income > 0 ? ' (' + Math.round((savings / income) * 100) + ' %)' : '';
    savEl.textContent = (savings >= 0 ? '+' : '') + fmtEur(savings) + pctSav;
    savEl.className = 'stat-val ' + (savings >= 0 ? 'green' : 'red');
  } else {
    savEl.textContent = '—';
    savEl.className = 'stat-val muted';
  }
}

// ── Einträge-Tab ───────────────────────────────────────────────────────────

let listMonthOffset = 0; // 0 = aktueller Monat

function getMonthKeyWithOffset(offset) {
  const now = new Date();
  const d   = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return toMonthKey(d);
}

function renderList() {
  const monthKey = getMonthKeyWithOffset(listMonthOffset);
  document.getElementById('listMonthLabel').textContent = monthLabel(monthKey);

  // Neueste zuerst: nach Datum, bei gleichem Datum nach Erfassungszeit
  const entries = loadEntries()
    .filter(e => toMonthKey(parseDay(e.date)) === monthKey)
    .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id));

  const listEl = document.getElementById('list');
  listEl.innerHTML = '';

  if (entries.length === 0) {
    listEl.innerHTML = '<li class="entry-empty">Keine Einträge in diesem Monat.</li>';
    return;
  }
  entries.forEach(e => {
    const li   = document.createElement('li');
    li.className  = 'entry-item';
    li.dataset.id = e.id;
    li.title      = 'Tippen zum Bearbeiten';
    const left = document.createElement('div');
    left.className = 'entry-main';
    const date = parseDay(e.date).toLocaleDateString('de-DE');
    const rem  = e.remarks ? `<div class="entry-remark">${escapeHtml(e.remarks)}</div>` : '';
    left.innerHTML = `<strong>${escapeHtml(e.category)}</strong><div class="small">${date}</div>${rem}`;

    const right = document.createElement('div');
    right.className = 'entry-right';
    right.innerHTML = `<span class="entry-amount">${fmtEur(e.price)}</span>
      <button class="entry-del" data-id="${e.id}" title="Eintrag löschen">🗑</button>`;

    li.appendChild(left);
    li.appendChild(right);
    listEl.appendChild(li);
  });

  listEl.querySelectorAll('.entry-del').forEach(btn => {
    btn.addEventListener('click', ev => {
      ev.stopPropagation();  // sonst öffnet sich zusätzlich der Bearbeiten-Dialog
      deleteEntry(btn.dataset.id);
    });
  });
  listEl.querySelectorAll('.entry-item').forEach(li => {
    li.addEventListener('click', () => openEditDialog(li.dataset.id));
  });
}

/** Löscht einen Eintrag ohne Rückfrage, bietet aber „Rückgängig“ an. */
function deleteEntry(id) {
  const snap = snapshotKeys([KEY]);
  const entry = loadEntries().find(e => String(e.id) === String(id));
  saveEntries(loadEntries().filter(e => String(e.id) !== String(id)));
  renderList();
  renderMonthSummary();
  toast('Eintrag gelöscht' + (entry ? ' (' + fmtEur(entry.price) + ')' : '') + '.',
        { actionLabel: 'Rückgängig', onAction: () => restoreSnapshot(snap) });
}

// ── Eintrag bearbeiten ─────────────────────────────────────────────────────

const editDialog  = document.getElementById('editDialog');
const editCatBtns = document.querySelectorAll('#editCategoryButtons .cat-btn');
let editId = null;

function setEditCategory(cat) {
  editCatBtns.forEach(b => b.classList.toggle('active', b.dataset.value === cat));
}
editCatBtns.forEach(btn => btn.addEventListener('click', () => setEditCategory(btn.dataset.value)));

function openEditDialog(id) {
  const entry = loadEntries().find(e => String(e.id) === String(id));
  if (!entry) return;
  editId = entry.id;
  document.getElementById('editPrice').value   = Number(entry.price).toFixed(2);
  document.getElementById('editDate').value    = entry.date;
  document.getElementById('editDate').max      = toDateStr(new Date());
  document.getElementById('editRemarks').value = entry.remarks || '';
  setEditCategory(entry.category);
  editDialog.showModal();
}

document.getElementById('editForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const price = parseFloat(document.getElementById('editPrice').value);
  const date  = document.getElementById('editDate').value;
  const activeCat = document.querySelector('#editCategoryButtons .cat-btn.active');
  if (!Number.isFinite(price) || price === 0) { toast('Bitte einen gültigen Preis eingeben.', { error: true }); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))     { toast('Bitte ein Datum wählen.', { error: true }); return; }

  const snap    = snapshotKeys([KEY]);
  const entries = loadEntries();
  const idx     = entries.findIndex(e => String(e.id) === String(editId));
  if (idx === -1) { editDialog.close(); return; }
  entries[idx] = {
    ...entries[idx],
    price,
    date,
    category: activeCat ? activeCat.dataset.value : entries[idx].category,
    remarks: document.getElementById('editRemarks').value.trim(),
  };
  saveEntries(entries);
  editDialog.close();
  renderList();
  renderMonthSummary();
  toast('Änderung gespeichert.', { actionLabel: 'Rückgängig', onAction: () => restoreSnapshot(snap) });
});

document.getElementById('editCancelBtn').addEventListener('click', () => editDialog.close());
document.getElementById('editDeleteBtn').addEventListener('click', () => {
  editDialog.close();
  deleteEntry(editId);
});

document.getElementById('prevMonthBtn').addEventListener('click', () => {
  listMonthOffset--;
  renderList();
});
document.getElementById('nextMonthBtn').addEventListener('click', () => {
  if (listMonthOffset < 0) { listMonthOffset++; renderList(); }
});

// ── Analyse-Tab ────────────────────────────────────────────────────────────

let analyseMonthOffset = 0;
let donutChartInstance = null;

const DONUT_COLORS = {
  Fixkosten: '#185FA5',
  Muss:      '#3B6D11',
  Soll:      '#BA7517',
  Kann:      '#993C1D',
};

function renderAnalyse() {
  const monthKey = getMonthKeyWithOffset(analyseMonthOffset);
  document.getElementById('analyseMonthLabel').textContent = monthLabel(monthKey);

  const entries  = loadEntries().filter(e => toMonthKey(parseDay(e.date)) === monthKey);
  const varSum   = entries.reduce((s, e) => s + Number(e.price), 0);
  const fixSum   = getFixedTotal(monthKey);
  const total    = varSum + fixSum;
  const income   = getIncomeForMonth(monthKey);
  const savings  = income !== null ? income - total : null;

  // Category sums
  const byCat = { Muss: 0, Soll: 0, Kann: 0 };
  entries.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.price); });

  // Donut data: Fixkosten first, then variable cats
  const labels = ['Fixkosten', 'Muss', 'Soll', 'Kann'];
  const data   = [fixSum, byCat.Muss, byCat.Soll, byCat.Kann];
  const colors = labels.map(l => DONUT_COLORS[l]);

  // Centre total
  document.getElementById('donutTotal').textContent = total > 0 ? fmtEur(total) : '0 €';

  // Draw / update chart
  const ctx = document.getElementById('donutChart').getContext('2d');
  if (donutChartInstance) donutChartInstance.destroy();

  donutChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: colors,
        borderWidth: 2,
        // Ringfugen in der Kartenfarbe, damit sie auch im Dark Mode passen
        borderColor: getComputedStyle(document.getElementById('analyseCard')).backgroundColor,
        hoverOffset: 4,
      }]
    },
    options: {
      responsive: false,
      cutout: '65%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ' ' + fmtEur(ctx.raw),
          }
        }
      }
    }
  });

  // Custom legend
  const legendEl = document.getElementById('donutLegend');
  legendEl.innerHTML = labels.map((lbl, i) =>
    '<div class="donut-leg-item">' +
      '<span class="donut-leg-sq" style="background:' + colors[i] + '"></span>' +
      '<span class="donut-leg-name">' + lbl + '</span>' +
      '<span class="donut-leg-amt">' + fmtEur(data[i]) + '</span>' +
    '</div>'
  ).join('');

  // Summary rows
  const incEl = document.getElementById('aIncome');
  incEl.textContent = income !== null ? fmtEur(income) : '—';
  incEl.className = 'analyse-val' + (income !== null ? ' green' : '');

  document.getElementById('aTotal').textContent = fmtEur(total);

  const savEl = document.getElementById('aSavings');
  if (savings !== null) {
    savEl.textContent = (savings >= 0 ? '+' : '') + fmtEur(savings);
    savEl.style.color = savings >= 0 ? '#1a7a52' : '#c0392b';
  } else {
    savEl.textContent = '—';
    savEl.style.color = '';
  }
}

document.getElementById('prevMonthAnalyseBtn').addEventListener('click', () => {
  analyseMonthOffset--;
  renderAnalyse();
  updateExportPreview();
});
document.getElementById('nextMonthAnalyseBtn').addEventListener('click', () => {
  if (analyseMonthOffset < 0) { analyseMonthOffset++; renderAnalyse(); updateExportPreview(); }
});

// ── CSV-Export (im Analyse-Tab) ────────────────────────────────────────────

const exportRangeEl    = document.getElementById('exportRange');
const exportFormatEl   = document.getElementById('exportFormat');
const customDatesEl    = document.getElementById('customDates');
const exportFromEl     = document.getElementById('exportFrom');
const exportToEl       = document.getElementById('exportTo');
const exportFilenameEl = document.getElementById('exportFilename');
const exportCountEl    = document.getElementById('exportCount');

const CATS = ['Muss', 'Soll', 'Kann'];

// CSV im deutschen Format, damit LibreOffice Calc / Excel mit deutscher
// Spracheinstellung die Datei direkt richtig einlesen:
// Semikolon als Trennzeichen, Dezimalkomma bei Beträgen, Datum als JJJJ-MM-TT.
const CSV_SEP = ';';

function q(s) {
  const str = String(s == null ? '' : s);
  return /[;,"\r\n]/.test(str)
    ? '"' + str.replace(/"/g, '""') + '"' : str;
}

/** Betrag mit Dezimalkomma, ohne Tausenderpunkt: 1234.5 → "1234,50" */
function num(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

// Option 2: flache Tabelle, eine Zeile pro Buchung/Fixkostenposition pro Monat
function buildCSVFlat(entries, monthKeys) {
  const lines = ['Datum;Monat;Typ;Kategorie;Position/Anmerkung;Betrag'];

  entries.forEach(e => {
    lines.push([
      e.date,
      toMonthKey(parseDay(e.date)),
      'variabel',
      q(e.category),
      q(e.remarks || ''),
      num(e.price)
    ].join(CSV_SEP));
  });

  monthKeys.forEach(mk => {
    getFixedCostsForMonthExport(mk).forEach(f => {
      const cat = f.category || 'Muss';
      const note = 'gueltig ab ' + (f.validFrom || 'immer') + (f.endMonth ? ' bis ' + f.endMonth : '');
      lines.push([
        mk + '-01',
        mk,
        'fix',
        q(cat),
        q(f.name + ' (' + note + ')'),
        num(f.amount)
      ].join(CSV_SEP));
    });

    // Einnahmen des Monats als eigene Zeile (Typ „Einnahme“)
    const income = getIncomeForMonth(mk);
    if (income !== null) {
      lines.push([mk + '-01', mk, 'Einnahme', '', 'Netto-Einnahmen', num(income)].join(CSV_SEP));
    }
  });

  return lines.join('\n');
}

// Option 3: eine Zeile pro Monat, Spalten für jede Kategorie (fix + variabel zusammen)
function buildCSVMonthly(entries, monthKeys) {
  const header = ['Monat', 'Einnahmen', 'Fixkosten_gesamt', ...CATS.map(c => 'Variabel_' + c), ...CATS.map(c => 'Fix_' + c), 'Ausgaben_gesamt', 'Ersparnis'];
  const lines  = [header.join(CSV_SEP)];

  monthKeys.forEach(mk => {
    const income     = getIncomeForMonth(mk) || '';
    const fixItems   = getFixedCostsForMonthExport(mk);
    const fixTotal   = fixItems.reduce((s, f) => s + Number(f.amount), 0);
    const varEntries = entries.filter(e => toMonthKey(parseDay(e.date)) === mk);

    const varByCat = {};
    CATS.forEach(c => { varByCat[c] = 0; });
    varEntries.forEach(e => { varByCat[e.category] = (varByCat[e.category] || 0) + Number(e.price); });

    const fixByCat = {};
    CATS.forEach(c => { fixByCat[c] = 0; });
    fixItems.forEach(f => { const c = f.category || 'Muss'; fixByCat[c] = (fixByCat[c] || 0) + Number(f.amount); });

    const varTotal   = CATS.reduce((s, c) => s + varByCat[c], 0);
    const totalOut   = fixTotal + varTotal;
    const savings    = income !== '' ? num(income - totalOut) : '';

    lines.push([
      mk,
      income !== '' ? num(income) : '',
      num(fixTotal),
      ...CATS.map(c => num(varByCat[c])),
      ...CATS.map(c => num(fixByCat[c])),
      num(totalOut),
      savings
    ].join(CSV_SEP));
  });

  return lines.join('\n');
}

function getRangeBounds(range) {
  const now = new Date();
  let from, to;
  if (range === 'thisMonth') {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
    to   = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  } else if (range === 'lastMonth') {
    from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    to   = new Date(now.getFullYear(), now.getMonth(), 0);
  } else if (range === 'custom') {
    from = exportFromEl.value ? parseDay(exportFromEl.value) : null;
    to   = exportToEl.value   ? parseDay(exportToEl.value)   : null;
  } else {
    from = null; to = null;
  }
  return { from, to };
}

function updateFilename() {
  const range  = exportRangeEl.value;
  const format = exportFormatEl.value;
  const now    = new Date();
  const suffix = format === 'monthly' ? '-monatlich' : '-detail';
  let name;
  if (range === 'thisMonth')       name = 'ausgaben-' + toMonthKey(now) + suffix;
  else if (range === 'lastMonth') {
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    name = 'ausgaben-' + toMonthKey(lm) + suffix;
  } else if (range === 'custom')   name = 'ausgaben-' + (exportFromEl.value || 'von') + '_' + (exportToEl.value || 'bis') + suffix;
  else                             name = 'ausgaben-gesamt' + suffix;
  exportFilenameEl.value = name + '.csv';
}

function updateExportPreview() {
  const { from, to } = getRangeBounds(exportRangeEl.value);
  const allEntries = loadEntries();
  const filtered = allEntries.filter(e => {
    const d = parseDay(e.date);
    if (from && d < from) return false;
    if (to   && d > new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59)) return false;
    return true;
  });

  const monthSet = new Set();
  filtered.forEach(e => monthSet.add(toMonthKey(parseDay(e.date))));

  if (from && to) {
    let cur = new Date(from.getFullYear(), from.getMonth(), 1);
    const end = new Date(to.getFullYear(), to.getMonth(), 1);
    while (cur <= end) { monthSet.add(toMonthKey(cur)); cur.setMonth(cur.getMonth() + 1); }
  } else if (exportRangeEl.value === 'all') {
    const allFixed  = loadFixedItems();
    const allMonths = [
      ...allEntries.map(e => toMonthKey(parseDay(e.date))),
      ...allFixed.map(it => (it.versions[0] && it.versions[0].from) || toMonthKey(new Date())),
      toMonthKey(new Date()),
    ].sort();
    if (allMonths.length > 0) {
      const [ey, em] = allMonths[0].split('-').map(Number);
      const [ly, lm] = allMonths[allMonths.length - 1].split('-').map(Number);
      let cur = new Date(ey, em - 1, 1);
      const end = new Date(ly, lm - 1, 1);
      while (cur <= end) { monthSet.add(toMonthKey(cur)); cur.setMonth(cur.getMonth() + 1); }
    }
  }

  const monthKeys = Array.from(monthSet).sort();
  const fmt = exportFormatEl.value === 'monthly' ? 'Monatszusammenfassung' : 'Detailtabelle';
  exportCountEl.textContent = fmt + ': ' + filtered.length + ' variable Einträge, ' + monthKeys.length + ' Monat(e).';
  return { filtered, monthKeys };
}

exportRangeEl.addEventListener('change', () => {
  customDatesEl.hidden = exportRangeEl.value !== 'custom';
  updateFilename();
  updateExportPreview();
});
exportFormatEl.addEventListener('change', () => { updateFilename(); updateExportPreview(); });
exportFromEl.addEventListener('change',   () => { updateFilename(); updateExportPreview(); });
exportToEl.addEventListener('change',     () => { updateFilename(); updateExportPreview(); });

document.getElementById('exportConfirmBtn').addEventListener('click', async () => {
  const { filtered, monthKeys } = updateExportPreview();
  if (filtered.length === 0 && monthKeys.length === 0) { toast('Keine Einträge im gewählten Zeitraum.', { error: true }); return; }
  const csv  = exportFormatEl.value === 'monthly'
    ? buildCSVMonthly(filtered, monthKeys)
    : buildCSVFlat(filtered, monthKeys);
  // Verschlüsselte ZIP oder reine CSV, siehe csvzip.js
  const done = await exportCsvMaybeZip(csv, exportFilenameEl.value || 'ausgaben.csv');
  if (done) toast(zipToggleEl.checked ? 'Verschlüsselte ZIP exportiert.' : 'CSV exportiert.');
});


// ── Einstellungen: Einnahmen ───────────────────────────────────────────────

const incomeInput    = document.getElementById('incomeInput');
const incomeSaveBtn  = document.getElementById('incomeSaveBtn');
const incomeClearBtn = document.getElementById('incomeClearBtn');

function prefillIncomeInput() {
  const monthKey = toMonthKey(new Date());
  const val = getIncomeForMonth(monthKey);
  incomeInput.value = val !== null ? val.toFixed(2) : '';
}

incomeSaveBtn.addEventListener('click', () => {
  const val = parseFloat(incomeInput.value);
  if (!Number.isFinite(val) || val <= 0) {
    toast('Bitte einen gültigen Betrag eingeben (größer als 0).', { error: true });
    return;
  }
  setIncomeForMonth(toMonthKey(new Date()), val);
  renderMonthSummary();
  toast('Einnahmen gespeichert: ' + fmtEur(val) + '.');
});

incomeClearBtn.addEventListener('click', () => {
  const snap = snapshotKeys([KEY_INCOME]);
  setIncomeForMonth(toMonthKey(new Date()), null);
  incomeInput.value = '';
  renderMonthSummary();
  toast('Einnahmen entfernt.', { actionLabel: 'Rückgängig', onAction: () => { restoreSnapshot(snap); prefillIncomeInput(); } });
});

// ── Einstellungen: Budget ──────────────────────────────────────────────────

const budgetInput    = document.getElementById('budgetInput');
const budgetSaveBtn  = document.getElementById('budgetSaveBtn');
const budgetClearBtn = document.getElementById('budgetClearBtn');

function prefillBudgetInput() {
  const budget = loadBudget();
  budgetInput.value = budget !== null ? budget.toFixed(2) : '';
}

budgetSaveBtn.addEventListener('click', () => {
  const val = parseFloat(budgetInput.value);
  if (!Number.isFinite(val) || val <= 0) {
    toast('Bitte ein gültiges Budget eingeben (größer als 0).', { error: true });
    return;
  }
  saveBudget(val);
  renderMonthSummary();
  toast('Budget gespeichert: ' + fmtEur(val) + '.');
});

budgetClearBtn.addEventListener('click', () => {
  const snap = snapshotKeys([KEY_BUDGET]);
  saveBudget(null);
  budgetInput.value = '';
  renderMonthSummary();
  toast('Budget entfernt.', { actionLabel: 'Rückgängig', onAction: () => { restoreSnapshot(snap); prefillBudgetInput(); } });
});

// ── Einstellungen: Fixkosten ───────────────────────────────────────────────

const TRASH_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/>' +
  '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

/** '2026-07' → 'Juli 2026', '' → 'Beginn' */
function fmtMonth(mk) {
  return mk ? monthLabel(mk) : 'Beginn';
}

function nextMonthKey(mk) {
  const [y, m] = mk.split('-').map(Number);
  return toMonthKey(new Date(y, m, 1));
}

const isMonthKey = v => /^\d{4}-\d{2}$/.test(v);

function findFixedItem(items, id) {
  return items.find(it => String(it.id) === String(id));
}

function renderFixedList() {
  prefillIncomeInput();
  prefillBudgetInput();
  document.getElementById('fixedValidFrom').placeholder = 'JJJJ-MM';
  if (!document.getElementById('fixedValidFrom').value) {
    document.getElementById('fixedValidFrom').value = toMonthKey(new Date());
  }

  const items = loadFixedItems();
  const ul    = document.getElementById('fixedList');
  ul.innerHTML = '';

  if (items.length === 0) {
    ul.innerHTML = '<li class="hint-text" style="padding:6px 0">Noch keine Fixkosten eingetragen.</li>';
    return;
  }

  const mk      = toMonthKey(new Date());
  const isEnded = it => !!(it.endMonth && it.endMonth <= mk);
  // Laufende zuerst, beendete unten; jeweils alphabetisch
  const sorted  = items.slice().sort((a, b) =>
    (isEnded(a) - isEnded(b)) || a.name.localeCompare(b.name, 'de'));

  sorted.forEach(it => {
    const ended    = isEnded(it);
    const cur      = versionForMonth(it, mk);
    const latest   = it.versions[it.versions.length - 1];
    const upcoming = latest && latest.from > mk ? latest : null;   // Preisänderung in der Zukunft
    const shown    = cur || (ended ? it.versions.filter(v => v.from < it.endMonth).pop() : null) || latest;
    const cat      = it.category || 'Muss';

    const meta = [];
    if (ended) {
      meta.push('beendet, nicht mehr gezählt ab ' + fmtMonth(it.endMonth));
    } else {
      if (cur) meta.push('seit ' + fmtMonth(cur.from));
      else if (it.versions[0]) meta.push('beginnt ' + fmtMonth(it.versions[0].from));
      if (upcoming && cur) meta.push('ab ' + fmtMonth(upcoming.from) + ': ' + fmtEur(upcoming.amount));
      if (it.endMonth) meta.push('endet, nicht mehr gezählt ab ' + fmtMonth(it.endMonth));
    }

    let history = '';
    if (it.versions.length > 1) {
      history =
        '<details class="fixed-history"><summary>Preisverlauf (' + it.versions.length + ')</summary><ul>' +
        it.versions.slice().reverse().map(v =>
          '<li><span>ab ' + escapeHtml(fmtMonth(v.from)) + '</span>' +
          '<span class="fixed-hist-amt">' + (Number(v.amount) > 0 ? fmtEur(v.amount) : 'pausiert') + '</span>' +
          '<button type="button" class="fixed-version-del" data-id="' + it.id + '" data-from="' + escapeHtml(v.from) + '"' +
          ' aria-label="Preis ab ' + escapeHtml(fmtMonth(v.from)) + ' löschen" title="Diesen Preis löschen (Tippfehler)">✕</button></li>'
        ).join('') +
        '</ul></details>';
    }

    const li = document.createElement('li');
    li.className = 'fixed-item' + (ended ? ' ended' : '');
    li.innerHTML =
      '<div class="fixed-row">' +
        '<span class="fixed-name">' + escapeHtml(it.name) + '</span>' +
        '<span class="fixed-cat cat-badge-' + cat.toLowerCase() + '">' + escapeHtml(cat) + '</span>' +
        '<span class="fixed-amt">' + fmtEur(shown ? shown.amount : 0) + '</span>' +
      '</div>' +
      '<div class="fixed-row fixed-row2">' +
        '<span class="fixed-meta">' + escapeHtml(meta.join(' · ')) + '</span>' +
        '<span class="fixed-actions">' +
          (ended ? '' : '<button type="button" class="fixed-change" data-id="' + it.id + '">Ändern ab…</button>') +
          '<button type="button" class="fixed-end" data-id="' + it.id + '"' +
          ' aria-label="' + escapeHtml((ended ? 'Beendete Zahlung bearbeiten: ' : 'Zahlung beenden: ') + it.name) + '"' +
          ' title="' + (ended ? 'Beendete Zahlung bearbeiten' : 'Zahlung beenden (frühere Monate bleiben erhalten)') + '">' +
          TRASH_SVG + '</button>' +
        '</span>' +
      '</div>' +
      history;
    ul.appendChild(li);
  });

  // Summenzeile
  const sumLi = document.createElement('li');
  sumLi.className = 'fixed-total-row';
  sumLi.innerHTML =
    '<span class="fixed-name"><strong>Gesamt (' + escapeHtml(monthLabel(mk)) + ')</strong></span>' +
    '<span class="fixed-amt"><strong>' + fmtEur(getFixedTotal(mk)) + '</strong></span>';
  ul.appendChild(sumLi);

  ul.querySelectorAll('.fixed-change').forEach(btn =>
    btn.addEventListener('click', () => openFixedChangeDialog(btn.dataset.id)));
  ul.querySelectorAll('.fixed-end').forEach(btn =>
    btn.addEventListener('click', () => openFixedEndDialog(btn.dataset.id)));
  ul.querySelectorAll('.fixed-version-del').forEach(btn =>
    btn.addEventListener('click', () => deleteFixedVersion(btn.dataset.id, btn.dataset.from)));
}

/** Nach jeder Änderung: speichern, neu zeichnen, Rückgängig anbieten. */
function commitFixed(items, snap, message, duration) {
  saveFixedItems(items);
  renderFixedList();
  renderMonthSummary();
  updateExportPreview();
  toast(message, { actionLabel: 'Rückgängig', onAction: () => restoreSnapshot(snap), duration });
}

function deleteFixedVersion(id, from) {
  const snap  = snapshotKeys([KEY_FIXED_V2]);
  const items = loadFixedItems();
  const it    = findFixedItem(items, id);
  if (!it || it.versions.length < 2) return;
  it.versions = it.versions.filter(v => v.from !== from);
  commitFixed(items, snap, 'Preis ab ' + fmtMonth(from) + ' gelöscht.');
}

// ── Dialog „Ändern ab…“ ────────────────────────────────────────────────────

const fixedChangeDialog = document.getElementById('fixedChangeDialog');
const fcCatBtns         = document.querySelectorAll('#fcCategoryButtons .cat-btn');
let fcId = null;

function setFcCategory(cat) {
  fcCatBtns.forEach(b => b.classList.toggle('active', b.dataset.value === cat));
}
fcCatBtns.forEach(btn => btn.addEventListener('click', () => setFcCategory(btn.dataset.value)));

function openFixedChangeDialog(id, preset = {}) {
  const it = findFixedItem(loadFixedItems(), id);
  if (!it) return;
  fcId = it.id;
  const mk  = preset.from || toMonthKey(new Date());
  const cur = versionForMonth(it, mk) || it.versions[it.versions.length - 1];
  document.getElementById('fcTitle').textContent = it.name + ' ändern';
  document.getElementById('fcAmount').value = preset.amount != null ? Number(preset.amount).toFixed(2)
                                              : (cur ? Number(cur.amount).toFixed(2) : '');
  document.getElementById('fcFrom').value   = mk;
  document.getElementById('fcName').value   = it.name;
  setFcCategory(it.category || 'Muss');
  fixedChangeDialog.showModal();
}

document.getElementById('fcCancelBtn').addEventListener('click', () => fixedChangeDialog.close());

document.getElementById('fcForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const amount = parseFloat(document.getElementById('fcAmount').value);
  const from   = document.getElementById('fcFrom').value.trim();
  const name   = document.getElementById('fcName').value.trim();
  const catBtn = document.querySelector('#fcCategoryButtons .cat-btn.active');

  if (!Number.isFinite(amount) || amount <= 0) { toast('Bitte einen gültigen Betrag eingeben.', { error: true }); return; }
  if (!isMonthKey(from)) { toast('„Gültig ab“ bitte als Monat wählen (JJJJ-MM).', { error: true }); return; }
  if (!name) { toast('Bitte eine Bezeichnung eingeben.', { error: true }); return; }

  const snap  = snapshotKeys([KEY_FIXED_V2]);
  const items = loadFixedItems();
  const it    = findFixedItem(items, fcId);
  if (!it) { fixedChangeDialog.close(); return; }
  if (items.some(o => o !== it && o.name.toLowerCase() === name.toLowerCase())) {
    toast('Es gibt schon eine Zahlung „' + name + '“.', { error: true });
    return;
  }

  const changes = [];
  if (name !== it.name) { changes.push('umbenannt'); it.name = name; }
  if (catBtn && catBtn.dataset.value !== (it.category || 'Muss')) { changes.push('Kategorie ' + catBtn.dataset.value); it.category = catBtn.dataset.value; }

  const curThen = versionForMonth({ ...it, endMonth: null }, from);
  if (!curThen || Number(curThen.amount) !== amount) {
    const same = it.versions.find(v => v.from === from);
    if (same) same.amount = amount; else it.versions.push({ from, amount });
    sortVersions(it);
    changes.unshift(fmtEur(amount) + ' ab ' + fmtMonth(from));
  }

  fixedChangeDialog.close();
  if (changes.length === 0) { toast('Keine Änderung.'); return; }
  commitFixed(items, snap, it.name + ': ' + changes.join(', ') + '. Frühere Monate unverändert.');
});

// ── Dialog „Zahlung beenden“ (Mülleimer) ───────────────────────────────────
// Setzt nur endMonth: frühere Monate behalten die Zahlung in Übersicht und Export.

const fixedEndDialog = document.getElementById('fixedEndDialog');
let feId = null;

function openFixedEndDialog(id) {
  const it = findFixedItem(loadFixedItems(), id);
  if (!it) return;
  feId = it.id;
  document.getElementById('feName').textContent = it.name;
  document.getElementById('feMonth').value = it.endMonth || nextMonthKey(toMonthKey(new Date()));
  document.getElementById('feResumeBtn').hidden = !it.endMonth;
  fixedEndDialog.showModal();
}

document.getElementById('feCancelBtn').addEventListener('click', () => fixedEndDialog.close());

document.getElementById('feForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const end = document.getElementById('feMonth').value.trim();
  if (!isMonthKey(end)) { toast('Bitte einen Monat wählen (JJJJ-MM).', { error: true }); return; }

  const snap  = snapshotKeys([KEY_FIXED_V2]);
  const items = loadFixedItems();
  const it    = findFixedItem(items, feId);
  if (!it) { fixedEndDialog.close(); return; }
  const first = it.versions[0] ? it.versions[0].from : '';
  if (first && end <= first) {
    toast('Das Ende liegt nicht nach dem Beginn (' + fmtMonth(first) + '). Für Tippfehler „Komplett löschen“ nutzen.', { error: true, duration: 6000 });
    return;
  }
  it.endMonth = end;
  fixedEndDialog.close();
  commitFixed(items, snap, it.name + ' wird ab ' + fmtMonth(end) + ' nicht mehr gezählt. Frühere Monate bleiben.', 10000);
});

document.getElementById('feResumeBtn').addEventListener('click', () => {
  const snap  = snapshotKeys([KEY_FIXED_V2]);
  const items = loadFixedItems();
  const it    = findFixedItem(items, feId);
  fixedEndDialog.close();
  if (!it) return;
  it.endMonth = null;
  commitFixed(items, snap, it.name + ' läuft weiter.');
});

document.getElementById('feDeleteBtn').addEventListener('click', () => {
  const snap  = snapshotKeys([KEY_FIXED_V2]);
  const items = loadFixedItems();
  const it    = findFixedItem(items, feId);
  fixedEndDialog.close();
  if (!it) return;
  commitFixed(items.filter(o => o !== it), snap,
    it.name + ' komplett gelöscht, auch aus früheren Monaten.', 15000);
});

// ── Neue Fixkosten ─────────────────────────────────────────────────────────

document.getElementById('fixedAddBtn').addEventListener('click', () => {
  const name      = document.getElementById('fixedName').value.trim();
  const amount    = parseFloat(document.getElementById('fixedAmount').value);
  const rawFrom   = document.getElementById('fixedValidFrom').value.trim();
  const category  = document.getElementById('fixedCategory').value || 'Muss';

  if (!name) { toast('Bitte eine Bezeichnung eingeben.', { error: true }); return; }
  if (!Number.isFinite(amount) || amount <= 0) { toast('Bitte einen gültigen Betrag eingeben.', { error: true }); return; }

  const validFrom = rawFrom || toMonthKey(new Date());
  if (!isMonthKey(validFrom)) {
    toast('„Gültig ab“ bitte als Monat wählen (JJJJ-MM).', { error: true });
    return;
  }

  const items    = loadFixedItems();
  const existing = items.find(it => it.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    // Gleicher Name = Preisänderung, nicht zweite Zahlung (sonst doppelt gezählt)
    toast('„' + existing.name + '“ gibt es schon. Neuer Betrag?', {
      error: true, actionLabel: 'Ändern ab…', duration: 8000,
      onAction: () => openFixedChangeDialog(existing.id, { amount, from: validFrom }),
    });
    return;
  }

  const snap = snapshotKeys([KEY_FIXED_V2]);
  items.push({ id: Date.now(), name, category, interval: 'monthly', endMonth: null,
               versions: [{ from: validFrom, amount }] });

  document.getElementById('fixedName').value      = '';
  document.getElementById('fixedAmount').value    = '';
  document.getElementById('fixedValidFrom').value = toMonthKey(new Date());
  document.querySelectorAll('.fixed-cat-btn').forEach((b, i) => b.classList.toggle('active', i === 0));
  document.getElementById('fixedCategory').value = 'Muss';
  commitFixed(items, snap, 'Fixkosten hinzugefügt: ' + name + ', ' + fmtEur(amount) + ' ab ' + fmtMonth(validFrom) + '.');
});

// ── Kategorie-Buttons (Ausgaben) ───────────────────────────────────────────

const catEl = document.getElementById('category');

// Nur die Buttons im Erfassen-Formular: die Fixkosten-Buttons tragen ebenfalls
// die Klasse .cat-btn und haben einen eigenen Handler (siehe unten).
const expenseCatBtns = document.querySelectorAll('#categoryButtons .cat-btn');

expenseCatBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    expenseCatBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    catEl.value = btn.dataset.value;
  });
});

// ── Kategorie-Buttons (Fixkosten) ──────────────────────────────────────────

document.querySelectorAll('.fixed-cat-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.fixed-cat-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('fixedCategory').value = btn.dataset.value;
  });
});

// ── Speichern ──────────────────────────────────────────────────────────────

document.getElementById('saveBtn').addEventListener('click', () => {
  const price    = parseFloat(document.getElementById('price').value);
  const category = catEl.value || 'Muss';
  const remarks  = document.getElementById('remarks').value.trim();

  const dateEl   = document.getElementById('entryDate');
  const today    = toDateStr(new Date());
  const date     = /^\d{4}-\d{2}-\d{2}$/.test(dateEl.value) ? dateEl.value : today;

  if (!Number.isFinite(price) || price === 0) {
    toast('Bitte einen gültigen Preis eingeben.', { error: true });
    return;
  }

  const entries = loadEntries();
  const id      = Date.now();
  entries.push({
    id,
    date,
    price: Number(price),
    category: String(category),
    remarks,
  });
  saveEntries(entries);

  document.getElementById('price').value   = '';
  document.getElementById('remarks').value = '';
  expenseCatBtns.forEach((b, i) => b.classList.toggle('active', i === 0));
  catEl.value = 'Muss';
  dateEl.value = today;  // nächster Eintrag wieder mit heutigem Datum

  renderMonthSummary();
  const when = date === today ? '' : ' am ' + parseDay(date).toLocaleDateString('de-DE');
  toast('Gespeichert: ' + fmtEur(price) + ' · ' + category + when + '.',
        { actionLabel: 'Rückgängig', onAction: () => deleteEntry(id) });
});

// ── Monatlicher Export-Reminder ────────────────────────────────────────────

function wurdeExportiert(monthKey) {
  return JSON.parse(store.getItem(KEY_EXPORTED) || '[]').includes(monthKey);
}
function markiereAlsExportiert(monthKey) {
  const liste = JSON.parse(store.getItem(KEY_EXPORTED) || '[]');
  if (!liste.includes(monthKey)) { liste.push(monthKey); store.setItem(KEY_EXPORTED, JSON.stringify(liste)); }
}

/**
 * Lädt eine CSV-Datei herunter (mit BOM, damit Excel Umlaute richtig liest).
 */
function downloadCsv(csv, filename) {
  downloadFile('\uFEFF' + csv, filename, 'text/csv;charset=utf-8;');
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  // Erst später freigeben, sonst bricht der Download in manchen Browsern ab.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Öffnet das Teilen-Menü des Geräts (Mail, Messenger, Drive …) mit der CSV
 * als Anhang. Wo das nicht geht (v. a. am Desktop), wird sie heruntergeladen.
 * Ein Web-App kann per mailto: keine Anhänge mitschicken, daher dieser Weg.
 * Gibt false zurück, wenn der Nutzer das Teilen abbricht.
 */
async function shareOrDownloadCsv(csv, filename, title) {
  return shareOrDownloadFile('\uFEFF' + csv, filename, 'text/csv', title);
}

async function shareOrDownloadFile(content, filename, type, title) {
  const file = new File([content], filename, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
      console.warn('[finapp] Teilen fehlgeschlagen, lade stattdessen herunter:', err);
    }
  }
  downloadFile(content, filename, type);
  return true;
}

async function exportMonth(monthKey, entries) {
  const csv  = buildCSVFlat(entries, [monthKey]);
  const done = await exportCsvMaybeZip(csv, `ausgaben-${monthKey}.csv`, { share: true, title: `Ausgaben ${monthLabel(monthKey)}` });
  if (!done) return;  // abgebrochen: Banner bleibt, Monat nicht als exportiert markieren
  markiereAlsExportiert(monthKey);
  document.getElementById('monthBanner').hidden = true;
}

function pruefeMonatsExport() {
  const heute       = new Date();
  const vormonat    = new Date(heute.getFullYear(), heute.getMonth() - 1, 1);
  const vormonatKey = toMonthKey(vormonat);
  const eintraege   = loadEntries().filter(e => toMonthKey(parseDay(e.date)) === vormonatKey);
  if (eintraege.length === 0 || wurdeExportiert(vormonatKey)) return;

  const summe = eintraege.reduce((s, e) => s + Number(e.price), 0).toFixed(2);
  document.getElementById('bannerText').textContent =
    `${monthLabel(vormonatKey)}: ${eintraege.length} Einträge, ${summe} € – noch nicht exportiert.`;
  document.getElementById('bannerExportBtn').onclick = () => exportMonth(vormonatKey, eintraege);
  document.getElementById('bannerSkipBtn').onclick   = () => {
    markiereAlsExportiert(vormonatKey);
    document.getElementById('monthBanner').hidden = true;
  };
  document.getElementById('monthBanner').hidden = false;
}

// ── Löschen (Einstellungen) ────────────────────────────────────────────────

document.getElementById('clearBtn').addEventListener('click', () => {
  const count = loadEntries().length;
  if (count === 0) { toast('Keine Ausgaben vorhanden.'); return; }
  if (!confirm(count + ' Ausgaben löschen?\n\nFixkosten, Einnahmen und Einstellungen bleiben erhalten.')) return;
  const snap = snapshotKeys([KEY]);
  store.removeItem(KEY);
  renderAll();
  toast(count + ' Ausgaben gelöscht.', { actionLabel: 'Rückgängig', onAction: () => restoreSnapshot(snap), duration: 15000 });
});

// ── Sicherung & Wiederherstellung (JSON) ───────────────────────────────────
// Enthält alle Keys dieser App (Präfix 'finapp:'), außer dem Sicherungsdatum.
// Ab Version 2 ist die Sicherung verschlüsselt: zum Laden braucht man das
// Passwort, das beim Erstellen der Sicherung galt. Version 1 (unverschlüsselt)
// kann weiterhin geladen werden.

const BACKUP_FORMAT = 'finapp-backup';

function appKeys() {
  return store.keys().filter(k => k.startsWith(KEY_PREFIX) && k !== KEY_LAST_BACKUP);
}

function renderLastBackup() {
  const raw = store.getItem(KEY_LAST_BACKUP);
  document.getElementById('lastBackupLabel').textContent = raw
    ? 'Letzte Sicherung: ' + new Date(raw).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Noch keine Sicherung erstellt.';
}

document.getElementById('backupBtn').addEventListener('click', async () => {
  const data = {};
  appKeys().forEach(k => { data[k] = store.getItem(k); });
  const createdAt = new Date().toISOString();
  const backup = { format: BACKUP_FORMAT, version: 2, encrypted: true, createdAt, ...(await Vault.encryptBackup(data)) };
  const filename = 'finapp-sicherung-' + toDateStr(new Date()) + '.json';
  const done = await shareOrDownloadFile(JSON.stringify(backup, null, 2), filename, 'application/json', 'Ausgaben-Tracker Sicherung');
  if (!done) return;
  store.setItem(KEY_LAST_BACKUP, backup.createdAt);
  renderLastBackup();
  toast('Verschlüsselte Sicherung erstellt (' + loadEntries().length + ' Ausgaben). Zum Laden wird dein aktuelles Passwort gebraucht.', { duration: 6000 });
});

const restoreFileEl = document.getElementById('restoreFile');
document.getElementById('restoreBtn').addEventListener('click', () => restoreFileEl.click());

restoreFileEl.addEventListener('change', async () => {
  const file = restoreFileEl.files[0];
  restoreFileEl.value = '';  // gleiche Datei später erneut wählbar
  if (!file) return;

  let backup;
  try { backup = JSON.parse(await file.text()); } catch { backup = null; }
  let data = backup && backup.format === BACKUP_FORMAT && backup.data;
  if (backup && backup.format === BACKUP_FORMAT && backup.encrypted) {
    data = null;
    let msg = 'Passwort, das beim Erstellen der Sicherung galt:';
    while (!data) {
      const pw = await askPassphrase('Sicherung entschlüsseln', msg);
      if (pw === null) return;
      try { data = await Vault.decryptBackup(backup, pw); }
      catch (err) {
        if (err.code !== 'WRONG_PASSWORD') { toast('Sicherung beschädigt oder unlesbar.', { error: true }); return; }
        msg = 'Falsches Passwort. Bitte erneut versuchen:';
      }
    }
  }
  const validData = data && typeof data === 'object' && !Array.isArray(data)
    && Object.entries(data).every(([k, v]) => k.startsWith(KEY_PREFIX) && typeof v === 'string');
  let entries = null;
  try { entries = JSON.parse(data[KEY] || '[]'); } catch { /* ungültig */ }
  if (!validData || !Array.isArray(entries)) {
    toast('Diese Datei ist keine gültige Sicherung des Ausgaben-Trackers.', { error: true });
    return;
  }

  const when = backup.createdAt ? new Date(backup.createdAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'unbekannt';
  if (!confirm('Sicherung vom ' + when + ' laden (' + entries.length + ' Ausgaben)?\n\nAlle aktuellen Daten auf diesem Gerät werden dadurch ersetzt.')) return;

  const keysBefore = appKeys();
  const snap = snapshotKeys([...new Set([...keysBefore, ...Object.keys(data)])]);
  keysBefore.forEach(k => store.removeItem(k));
  Object.entries(data).forEach(([k, v]) => { if (k !== KEY_LAST_BACKUP && k !== Vault.VAULT_KEY) store.setItem(k, v); });
  initTheme();
  renderAll();
  toast('Sicherung geladen: ' + entries.length + ' Ausgaben.', { actionLabel: 'Rückgängig', onAction: () => { restoreSnapshot(snap); initTheme(); }, duration: 15000 });
});

// ── Export-Vorschau initialisieren ─────────────────────────────────────────

function initExport() {
  exportRangeEl.value  = 'thisMonth';
  exportFormatEl.value = 'flat';
  customDatesEl.hidden = true;
  updateFilename();
  updateExportPreview();
}

// ── Start ──────────────────────────────────────────────────────────────────

// Theme sofort (liegt unverschlüsselt), alles andere erst nach dem Entsperren
// (siehe lock.js, das startApp() aufruft).
initTheme();
document.getElementById('versionLabel').textContent = APP_VERSION;

function startApp() {
  document.getElementById('entryDate').value = toDateStr(new Date());
  document.getElementById('entryDate').max   = toDateStr(new Date());
  renderMonthSummary();
  renderList();
  initExport();
  renderLastBackup();
  pruefeMonatsExport();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('service-worker.js').then(reg => {
    reg.update();
    // Neue Version: im entsperrten Zustand nicht mitten in der Nutzung neu laden
    // (das würde sperren), sondern beim nächsten Sperren – das lädt ohnehin neu.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!Vault.isUnlocked()) window.location.reload();
    });
  }).catch(() => {});
}
