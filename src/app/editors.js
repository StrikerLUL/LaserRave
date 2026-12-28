// DMX / Art-Net output, performance tiers, pattern editor, undo, help bar, project export.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { saveSettings, PERSISTED_KEYS } from '../Settings.js';
import {
    CUSTOM_PREFIX, PATTERN_SHAPES, PATTERN_GATES, makePattern, sanitizePattern, patternPose,
    upsertPattern, uniqueId, savePatterns
} from '../PatternEditor.js';
import { DMXOutput, DMX_DEFAULTS, describePatch } from '../DMXOutput.js';
import { FIXTURE_PROFILES } from '../ArtNet.js';
import { PERFORMANCE_TIERS } from '../Performance.js';
import { UndoStack, undoKey } from '../UndoStack.js';
import {
    startTour, shouldShowTour, markTourDone, loadUiLevel, saveUiLevel, tagProSections,
    applyUiLevel
} from '../Tour.js';
import { ALL_PATTERN_NAMES } from '../LaserPatterns.js';
import { patternLabel } from '../PatternNames.js';
import {
    showKey, applyShow, putShow, getAllShows, buildProject, parseProject
} from '../ShowStore.js';
import { appState } from './state.js';
import { laserObjects, movingHeadObjects } from './lasers.js';
import { features, getBeatPhase } from './playback.js';
import {
    _settingsStorage, cueUndoRedo, fillCueValues, renderCueList, saveShowNow, syncSettingsUI,
    toggleShortcutOverlay
} from './cueEditor.js';
import { switchMode } from './beamControls.js';
import { showOverride, updateTimeline } from './timeline.js';
import { applyPerformanceTier } from './laserAnimation.js';
import { stageBuilder } from './controllers.js';

export let dmxOut; // set in setupEditors()
const DMX_STATUS_TEXT = { off: 'aus', connecting: 'verbinde…', connected: 'verbunden', error: 'keine Brücke' };
// Lasers: pan relative to where the fixture points (baseYaw), tilt as rendered.
export function collectDmxFixtures() {
  const lasers = laserObjects.map(l => ({
    intensity: l.dmxOp ?? 0, r: l.dmxR ?? 0, g: l.dmxG ?? 0, b: l.dmxB ?? 0,
    pan: Math.atan2(Math.sin(l.rot.y - (l.baseYaw || 0)), Math.cos(l.rot.y - (l.baseYaw || 0))),
    tilt: l.rot.x,
    height: l.pos ? l.pos.y : undefined,
    strobe: showOverride.strobe || appState.cueState.strobe,
  }));
  const heads = movingHeadObjects.map(mh => ({
    intensity: mh.dmxOp ?? 0, r: mh.dmxR ?? 0, g: mh.dmxG ?? 0, b: mh.dmxB ?? 0,
    pan: Math.atan2(Math.sin(mh.headState.pan), Math.cos(mh.headState.pan)),
    tilt: mh.headState.tilt - Math.PI * 0.28, // rest position = centre of the tilt range
    strobe: false,
  }));
  if (showOverride.blackout || appState.cueState.blackout || features.first('forceBlackout')) { lasers.forEach(f => { f.intensity = 0; f.strobe = false; }); heads.forEach(f => { f.intensity = 0; }); }
  // safety zones, panic … (src/features/*: dmxFixtures hook)
  features.call('dmxFixtures', { lasers, heads });
  return { lasers, heads };
}
function fillSelect(sel, entries, value) {
  if (!sel) return;
  sel.innerHTML = '';
  for (const [v, label] of entries) { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); }
  if (value !== undefined) sel.value = value;
}
function dmxPatchInfo() {
  const el = document.getElementById('dmx-patch-info');
  if (!el) return;
  const d = describePatch(laserObjects.length, movingHeadObjects.length, CFG.dmx);
  el.textContent = `${d.lasers} Laser: ${d.laserRange} · ${d.heads} Moving Heads: ${d.headRange} · ` +
    `${d.universes} Universe${d.universes === 1 ? '' : 's'}` +
    (d.universes > (CFG.dmx.maxUniverses || 8) ? ` (nur die ersten ${CFG.dmx.maxUniverses || 8} werden gesendet, Anzahl begrenzen)` : '');
}
export function syncDmxUI() {
  const d = CFG.dmx;
  const $ = id => document.getElementById(id);
  if ($('param-dmx-enabled')) $('param-dmx-enabled').checked = !!d.enabled;
  if ($('param-dmx-url')) $('param-dmx-url').value = d.url;
  if ($('param-dmx-universe')) $('param-dmx-universe').value = String(d.universe);
  if ($('param-dmx-laser-start')) $('param-dmx-laser-start').value = String(d.laserStart);
  if ($('param-dmx-mh-start')) $('param-dmx-mh-start').value = String(d.mhStart);
  if ($('param-dmx-max-lasers')) $('param-dmx-max-lasers').value = String(d.maxLasers || 0);
  if ($('param-dmx-max-heads')) $('param-dmx-max-heads').value = String(d.maxHeads || 0);
  const profiles = kinds => Object.entries(FIXTURE_PROFILES)
    .filter(([k, p]) => kinds.includes(p.kind || 'any') || k === d.laserProfile || k === d.mhProfile)
    .map(([k, p]) => [k, (p.custom ? '★ ' : '') + p.label]);
  fillSelect($('param-dmx-laser-profile'), profiles(['laser', 'any']), d.laserProfile);
  fillSelect($('param-dmx-mh-profile'), profiles(['head', 'any']), d.mhProfile);
  dmxPatchInfo();
}
function bindDmxInput(id, key, parse, evt = 'change') {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener(evt, () => {
    const wasOn = CFG.dmx.enabled;
    CFG.dmx[key] = parse(el);
    if (key === 'enabled' && wasOn && !CFG.dmx.enabled) dmxOut.blackout(CFG.dmx.universe | 0);
    if (key === 'url' && dmxOut.state !== 'off') dmxOut.disconnect();
    saveSettings(_settingsStorage, CFG);
    dmxPatchInfo();
  });
}
const intIn = (lo, hi) => el => Math.max(lo, Math.min(hi, parseInt(el.value, 10) || lo));

// ── Performance tier ──────────────────────────────────────────
export function syncPerformanceUI() {
  const sel = document.getElementById('param-performance-tier');
  if (!sel) return;
  if (!sel.options.length) fillSelect(sel, Object.entries(PERFORMANCE_TIERS));
  sel.value = CFG.performanceTier in PERFORMANCE_TIERS ? CFG.performanceTier : 'auto';
}

// ── Pattern editor ────────────────────────────────────────────
const PE_SLIDERS = [
  ['spread', 'Breite', 0, 2, 0.05],
  ['size', 'Größe', 0, 2, 0.05],
  ['speed', 'Tempo', 0, 4, 0.25],
  ['tilt', 'Neigung (°)', -45, 45, 1],
  ['phaseSpread', 'Versatz', 0, 1, 0.05],
  ['gateRate', 'Ein/Aus-Tempo', 0.25, 4, 0.25],
  ['bassTilt', 'Bass → Neigung', 0, 1, 0.05],
  ['midPan', 'Mitten → Schwenk', 0, 1, 0.05],
];
let peCurrent; // set in setupEditors()
let peLive = false;
let peHistory; // set in setupEditors()
let peCommitTimer = 0;
// sliders fire many input events: record one step when they pause
function peCommit(debounce = false) {
  clearTimeout(peCommitTimer);
  const go = () => { if (peHistory.commit({ cur: peCurrent, list: appState.customPatterns.filter(p => p.id !== '__live__') })) appState.undoArea = 'pattern'; updateUndoButtons(); };
  if (debounce) peCommitTimer = setTimeout(go, 400); else go();
}
function peUndoRedo(which) {
  clearTimeout(peCommitTimer);
  const st = which === 'redo' ? peHistory.redo() : peHistory.undo();
  if (st === undefined) return false;
  peCurrent = st.cur;
  appState.customPatterns = [...st.list, ...appState.customPatterns.filter(p => p.id === '__live__')];
  savePatterns(_settingsStorage, st.list);
  fillCueValues();
  peFillControls();
  peApplyLive();
  updateUndoButtons();
  return true;
}
export function peFillControls() {
  const $ = id => document.getElementById(id);
  fillSelect($('pe-list'), [['', '— neues Muster —'], ...appState.customPatterns.map(p => [p.id, p.name])],
    appState.customPatterns.some(p => p.id === peCurrent.id) ? peCurrent.id : '');
  if ($('pe-name')) $('pe-name').value = peCurrent.name;
  fillSelect($('pe-shape'), Object.entries(PATTERN_SHAPES), peCurrent.shape);
  fillSelect($('pe-gate'), Object.entries(PATTERN_GATES), peCurrent.gate);
  if ($('pe-beat')) $('pe-beat').checked = peCurrent.beatLocked;
  const box = $('pe-sliders');
  if (box) {
    box.innerHTML = '';
    for (const [key, label, min, max, step] of PE_SLIDERS) {
      const wrap = document.createElement('label');
      wrap.style.cssText = 'display:flex; flex-direction:column; gap:4px; margin-bottom:6px;';
      const txt = document.createElement('span');
      txt.textContent = `${label}: ${peCurrent[key]}`;
      const inp = document.createElement('input');
      Object.assign(inp, { type: 'range', min, max, step, value: peCurrent[key] });
      inp.addEventListener('input', () => {
        peCurrent = sanitizePattern({ ...peCurrent, [key]: +inp.value });
        txt.textContent = `${label}: ${peCurrent[key]}`;
        peApplyLive();
        peCommit(true);
      });
      wrap.append(txt, inp);
      box.appendChild(wrap);
    }
  }
}
function peReadControls() {
  const $ = id => document.getElementById(id);
  peCurrent = sanitizePattern({
    ...peCurrent,
    name: $('pe-name') ? $('pe-name').value : peCurrent.name,
    shape: $('pe-shape') ? $('pe-shape').value : peCurrent.shape,
    gate: $('pe-gate') ? $('pe-gate').value : peCurrent.gate,
    beatLocked: $('pe-beat') ? $('pe-beat').checked : peCurrent.beatLocked,
  });
}
// While "test live" is on, the edited (unsaved) pattern drives the show.
function peApplyLive() {
  appState.customPatterns = appState.customPatterns.filter(p => p.id !== '__live__');
  if (peLive) {
    appState.customPatterns.push({ ...peCurrent, id: '__live__' });
    showOverride.pattern = CUSTOM_PREFIX + '__live__';
  } else if (showOverride.pattern === CUSTOM_PREFIX + '__live__') {
    showOverride.pattern = null;
  }
  const btn = document.getElementById('pe-live');
  if (btn) { btn.textContent = peLive ? '■ Live stoppen' : '▶ Live testen'; btn.style.borderColor = peLive ? 'var(--accent)' : ''; }
}
function peStorePatterns() {
  savePatterns(_settingsStorage, appState.customPatterns.filter(p => p.id !== '__live__'));
  fillCueValues();
  peFillControls();
  peCommit();
}

// ── Undo / redo (Strg+Z / Strg+Y) for the stage builder and the pattern editor ──
export function updateUndoButtons() {
  const set = (id, on) => { const b = document.getElementById(id); if (b) b.disabled = !on; };
  set('btn-builder-undo', stageBuilder.history.canUndo); set('btn-builder-redo', stageBuilder.history.canRedo);
  set('pe-undo', peHistory.canUndo); set('pe-redo', peHistory.canRedo);
}

// ── Phone remote: send it the pattern list, handle pattern / cue commands ──
function remotePatternList() {
  return [
    { value: 'auto', label: 'Auto' },
    ...ALL_PATTERN_NAMES.map(k => ({ value: k, label: patternLabel(k) })),
    ...appState.customPatterns.filter(p => p.id !== '__live__').map(p => ({ value: CUSTOM_PREFIX + p.id, label: '★ ' + p.name })),
  ];
}
export function sendRemoteInfo() {
  const mp = window.mpSystem;
  if (!mp || !mp.remotes || !mp.remotes.length) return;
  const cues = (appState.songMap && appState.songMap.cues) || [];
  const info = { type: 'remote-info', patterns: remotePatternList(), cues: cues.length, pattern: showOverride.pattern || 'auto' };
  for (const c of mp.remotes) { try { if (c.open) c.send(info); } catch (e) { /* closed */ } }
}

// ── Project export / import (all shows, custom patterns, settings) ─────
function setProjectStatus(msg) {
  const el = document.getElementById('project-status');
  if (el) el.textContent = msg;
}

export function setupEditors() {
    // ════════════════════════════════════════════════════════════════
    //  DMX / Art-Net output, pattern editor, performance tiers
    // ════════════════════════════════════════════════════════════════
    CFG.dmx = { ...DMX_DEFAULTS, ...(CFG.dmx || {}) };
    dmxOut = new DMXOutput();
    dmxOut.onStatus = (state, detail) => {
      const el = document.getElementById('dmx-status');
      if (!el) return;
      el.textContent = DMX_STATUS_TEXT[state] + (state === 'connected' && detail ? ` → ${detail}` : '');
      el.style.color = state === 'connected' ? 'var(--accent)' : state === 'error' ? '#ff6b6b' : '#888';
    };
    bindDmxInput('param-dmx-enabled', 'enabled', el => el.checked);
    bindDmxInput('param-dmx-url', 'url', el => el.value.trim() || DMX_DEFAULTS.url);
    bindDmxInput('param-dmx-universe', 'universe', intIn(0, 32767));
    bindDmxInput('param-dmx-laser-start', 'laserStart', intIn(1, 512));
    bindDmxInput('param-dmx-mh-start', 'mhStart', intIn(0, 512));
    bindDmxInput('param-dmx-max-lasers', 'maxLasers', intIn(0, 9999));
    bindDmxInput('param-dmx-max-heads', 'maxHeads', intIn(0, 9999));
    bindDmxInput('param-dmx-laser-profile', 'laserProfile', el => el.value);
    bindDmxInput('param-dmx-mh-profile', 'mhProfile', el => el.value);
    syncDmxUI();
    {
      const sel = document.getElementById('param-performance-tier');
      syncPerformanceUI();
      if (sel) sel.addEventListener('change', () => {
        CFG.performanceTier = sel.value;
        saveSettings(_settingsStorage, CFG);
        applyPerformanceTier(true);
      });
      const fpsLbl = document.getElementById('val-perf-fps');
      if (fpsLbl) setInterval(() => {
        if (document.hidden || !appState.smoothedFPS) return;
        fpsLbl.textContent = `${Math.round(appState.smoothedFPS)} FPS`;
      }, 1000);
    }
    peCurrent = makePattern();
    peHistory = new UndoStack({ limit: 100 });
    {
      const $ = id => document.getElementById(id);
      peFillControls();
      peHistory.reset({ cur: peCurrent, list: appState.customPatterns.filter(p => p.id !== '__live__') });
      ['pe-name', 'pe-shape', 'pe-gate', 'pe-beat'].forEach(id => {
        const el = $(id);
        if (el) el.addEventListener(id === 'pe-name' ? 'input' : 'change', () => { peReadControls(); peApplyLive(); peCommit(id === 'pe-name'); });
      });
      if ($('pe-list')) $('pe-list').addEventListener('change', e => {
        const found = appState.customPatterns.find(p => p.id === e.target.value && p.id !== '__live__');
        peCurrent = found ? { ...found } : makePattern();
        peFillControls();
        peApplyLive();
        peCommit();
      });
      if ($('pe-new')) $('pe-new').addEventListener('click', () => { peCurrent = makePattern(); peFillControls(); peApplyLive(); peCommit(); });
      if ($('pe-save')) $('pe-save').addEventListener('click', () => {
        peReadControls();
        const saved = appState.customPatterns.filter(p => p.id !== '__live__');
        if (!saved.some(p => p.id === peCurrent.id)) peCurrent.id = uniqueId(saved, peCurrent.name);
        appState.customPatterns = upsertPattern(appState.customPatterns, peCurrent);
        peStorePatterns();
        peApplyLive();
      });
      if ($('pe-delete')) $('pe-delete').addEventListener('click', () => {
        appState.customPatterns = appState.customPatterns.filter(p => p.id !== peCurrent.id);
        peCurrent = makePattern();
        peStorePatterns();
        peApplyLive();
      });
      if ($('pe-live')) $('pe-live').addEventListener('click', () => { peLive = !peLive; peReadControls(); peApplyLive(); });
      if ($('pe-export')) $('pe-export').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(appState.customPatterns.filter(p => p.id !== '__live__'), null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'laserrave-muster.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
      if ($('pe-import')) $('pe-import').addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const data = JSON.parse(await file.text());
          for (const p of (Array.isArray(data) ? data : [data])) {
            const s = sanitizePattern(p);
            if (s && s.id !== '__live__') appState.customPatterns = upsertPattern(appState.customPatterns, s);
          }
          peStorePatterns();
        } catch (err) {
          console.warn('Pattern import failed:', err);
        }
        e.target.value = '';
      });

      // Preview: the truss seen from the audience, beams fanning up into the room.
      const cv = $('pe-preview');
      const ctx = cv && cv.getContext ? cv.getContext('2d') : null;
      if (ctx) {
        const draw = () => {
          requestAnimationFrame(draw);
          if (document.hidden || !cv.offsetParent) return; // Studio panel closed
          const w = cv.width, h = cv.height;
          ctx.fillStyle = '#05060a';
          ctx.fillRect(0, 0, w, h);
          const n = Math.max(2, Math.min(16, laserObjects.length || 8));
          const tNow = performance.now() / 1000;
          const beatPos = appState.playing ? getBeatPhase() : tNow * 2;
          const bassNow = appState.playing ? (typeof rtBass === 'number' ? rtBass : 0.5) : 0.5 + 0.5 * Math.sin(tNow * 8);
          ctx.lineCap = 'round';
          for (let i = 0; i < n; i++) {
            const pose = patternPose(peCurrent, i, n, tNow, { bass: bassNow, mid: 0.3, beatPos });
            const x0 = w * (0.1 + 0.8 * (n > 1 ? i / (n - 1) : 0.5));
            const y0 = h - 8;
            // pan → horizontal angle, tilt → beam length (more tilt = aims lower = shorter)
            const len = h * (0.95 - Math.min(0.6, Math.max(-0.2, pose.tilt)) * 0.9);
            const x1 = x0 + Math.sin(pose.pan) * len;
            const y1 = y0 - Math.cos(pose.pan) * len;
            const hue = (i * 360 / n) % 360;
            ctx.strokeStyle = `hsla(${hue}, 90%, 60%, ${0.1 + 0.9 * pose.gate})`;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
            ctx.fillStyle = '#888';
            ctx.fillRect(x0 - 3, y0, 6, 4);
          }
        };
        requestAnimationFrame(draw);
      }
    }
    {
      const mkBtn = (id, text, title, fn) => {
        const b = document.createElement('button');
        b.id = id; b.className = 'tl-btn'; b.textContent = text; b.title = title;
        b.addEventListener('click', fn);
        return b;
      };
      const clear = document.getElementById('btn-builder-clear');
      if (clear) {
        clear.textContent = 'Leeren';
        clear.before(mkBtn('btn-builder-undo', '↶', 'Rückgängig (Strg+Z)', () => stageBuilder.undoRedo('undo')),
          mkBtn('btn-builder-redo', '↷', 'Wiederholen (Strg+Y)', () => stageBuilder.undoRedo('redo')));
      }
      const peNew = document.getElementById('pe-new');
      if (peNew) {
        peNew.after(mkBtn('pe-undo', '↶', 'Rückgängig (Strg+Z)', () => peUndoRedo('undo')),
          mkBtn('pe-redo', '↷', 'Wiederholen (Strg+Y)', () => peUndoRedo('redo')));
      }
      updateUndoButtons();
      window.addEventListener('keydown', e => {
        const which = undoKey(e);
        if (!which) return;
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === 'INPUT' && document.activeElement.type === 'text' || tag === 'TEXTAREA') return; // native text undo
        let done = false;
        if (stageBuilder.active) done = stageBuilder.undoRedo(which);
        else if (appState.currentMode === 'studio') done = appState.undoArea === 'cues' ? cueUndoRedo(which) : peUndoRedo(which);
        if (done || stageBuilder.active || appState.currentMode === 'studio') e.preventDefault();
      });
    }
    // ── Help bar: tour, simple/pro panels, shortcut overview ──────────────
    {
      const store = typeof localStorage !== 'undefined' ? localStorage : null;
      tagProSections(document);
      let uiLevel = loadUiLevel(store);
      applyUiLevel(document, uiLevel);
      const header = document.querySelector('#ui-container header') || document.querySelector('header');
      if (header) {
        const bar = document.createElement('div');
        bar.id = 'help-bar';
        const mk = (id, text, title, fn) => {
          const b = document.createElement('button');
          b.id = id; b.className = 'tl-btn'; b.textContent = text; b.title = title;
          b.addEventListener('click', fn);
          bar.appendChild(b);
          return b;
        };
        const lvl = mk('btn-ui-level', '', 'Profi-Einstellungen (DMX, Leistung, Bühnenlicht, Pyro, Pattern-Editor …) aus- oder einblenden', () => {
          uiLevel = uiLevel === 'simple' ? 'pro' : 'simple';
          saveUiLevel(store, uiLevel);
          applyUiLevel(document, uiLevel);
          lvl.textContent = uiLevel === 'simple' ? 'Ansicht: Einfach' : 'Ansicht: Profi';
        });
        lvl.textContent = uiLevel === 'simple' ? 'Ansicht: Einfach' : 'Ansicht: Profi';
        mk('btn-help-keys', 'Tasten', 'Tastenkürzel anzeigen und ändern', () => toggleShortcutOverlay());
        mk('btn-help-tour', 'Tour', 'Kurze Einführung starten', () => runTour());
        header.appendChild(bar);
      }
      function runTour() {
        startTour(document, {
          switchTab: name => { if (appState.currentMode !== name) switchMode(name); },
          onEnd: () => markTourDone(store),
        });
      }
      if (shouldShowTour(store) && !new URLSearchParams(location.search).has('join')) setTimeout(runTour, 1200);
    }
    setInterval(sendRemoteInfo, 3000);
    // Remember which panel sections were folded in
    {
      const KEY = 'laserrave.collapsed.v1';
      let folded = [];
      try { folded = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { folded = []; }
      // without the section icon (src/features/uiShell.js adds it as a .sec-icon span)
      const labelKey = l => [...l.childNodes].filter(n => !(n.classList && n.classList.contains('sec-icon'))).map(n => n.textContent).join('').trim().slice(0, 60);
      document.querySelectorAll('.controls-section-label').forEach(label => {
        const grid = label.nextElementSibling;
        if (folded.includes(labelKey(label)) && grid && grid.classList.contains('controls-grid')) {
          label.classList.add('collapsed');
          grid.classList.add('collapsed');
        }
        label.addEventListener('click', () => setTimeout(() => {
          const now = [...document.querySelectorAll('.controls-section-label.collapsed')].map(labelKey);
          try { localStorage.setItem(KEY, JSON.stringify(now)); } catch (e) { /* private mode */ }
        }, 0));
      });
    }
    document.getElementById('btn-project-export')?.addEventListener('click', async () => {
      saveShowNow();
      const shows = await getAllShows();
      const settings = {};
      for (const k of PERSISTED_KEYS) if (typeof CFG[k] !== 'undefined') settings[k] = CFG[k];
      const project = buildProject({ shows, patterns: appState.customPatterns.filter(p => p.id !== '__live__'), settings });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
      a.download = `laserrave-projekt-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setProjectStatus(`Gesichert: ${Object.keys(shows).length} Songs, ${project.patterns.length} Muster.`);
    });
    document.getElementById('btn-project-import')?.addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const proj = parseProject(JSON.parse(await file.text()));
        if (!proj) { setProjectStatus('Das ist keine LaserRave-Projektdatei.'); return; }
        for (const [k, show] of Object.entries(proj.shows)) await putShow(k, show);
        for (const p of proj.patterns) {
          const sp = sanitizePattern(p);
          if (sp && sp.id !== '__live__') appState.customPatterns = upsertPattern(appState.customPatterns, sp);
        }
        peStorePatterns();
        for (const k of PERSISTED_KEYS) {
          if (!(k in proj.settings)) continue;
          if (typeof CFG[k] !== 'undefined' && typeof proj.settings[k] !== typeof CFG[k]) continue;
          CFG[k] = k === 'dmx' ? { ...DMX_DEFAULTS, ...proj.settings[k] } : proj.settings[k];
        }
        saveSettings(_settingsStorage, CFG);
        syncSettingsUI();
        syncDmxUI();
        if (appState.songMap && appState.songMap.cacheKey && proj.shows[showKey(appState.songMap.cacheKey)]) {
          applyShow(appState.songMap, proj.shows[showKey(appState.songMap.cacheKey)]);
          renderCueList();
          appState.waveformValid = false;
          updateTimeline();
        }
        setProjectStatus(`Geladen: ${Object.keys(proj.shows).length} Songs, ${proj.patterns.length} Muster.`);
      } catch (err) {
        setProjectStatus('Projekt konnte nicht gelesen werden: ' + err.message);
      }
    });
}
