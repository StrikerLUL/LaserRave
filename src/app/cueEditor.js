// Beat editor and the cue list (Studio tab).
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { loadSettings, saveSettings } from '../Settings.js';
import { CUSTOM_PREFIX } from '../PatternEditor.js';
import {
    SHORTCUT_ACTIONS, defaultBindings, loadBindings, saveBindings, assignKey, actionForKey,
    keyLabel
} from '../Shortcuts.js';
import { ALL_PATTERN_NAMES } from '../LaserPatterns.js';
import { LAYER_PRESETS, describeLayer } from '../LaserLayers.js';
import { putCachedAnalysis } from '../AnalysisCache.js';
import { showKey, extractShow, putShow } from '../ShowStore.js';
import {
    shiftBeatGrid, rotateDownbeat, scaleBeatGrid, toggleDropAt, beatsBpm
} from '../MusicAnalysis.js';
import { findBeatIndex } from '../BeatSync.js';
import {
    CUE_COLORS, CUE_LABELS, EFFECT_CUE_VALUES, makeCue, addCue, removeCue, sanitizeCues
} from '../Cues.js';
import { appState } from './state.js';
import { features, getSyncTime, refreshLaserColors } from './playback.js';
import { toggleFullscreen } from './songAnalysis.js';
import {
    liveInputActive, liveInputKind, startLiveInput, stopLiveInput, togglePlay, toggleRecording
} from './transport.js';
import { beatCrossing, showOverride, updateTimeline } from './timeline.js';
import { handleRemoteCommand } from './remoteSync.js';
import { syncPerformanceUI } from './editors.js';

// ── Beat editor: fix the detected grid by hand ─────────────────
function applyGridEdit(fn) {
  if (!appState.songMap || !appState.songMap.beats || !appState.audioBuffer) return;
  fn();
  appState.songMap.bpm = beatsBpm(appState.songMap.beats);
  beatCrossing.reset();
  appState._dropTimesCache = { map: null, times: [] };
  appState.waveformValid = false;
  updateTimeline();
  appState.songMap.gridEdited = true;
  if (appState.songMap.cacheKey) putCachedAnalysis(appState.songMap.cacheKey, appState.songMap).catch(() => {});
  saveShowNow();
}
export function saveShowNow() {
  if (!appState.songMap || !appState.songMap.cacheKey) return;
  putShow(showKey(appState.songMap.cacheKey), extractShow(appState.songMap, appState.songMap.fileName)).catch(() => {});
}
const _gridBtn = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', () => applyGridEdit(fn)); };
let btnLiveInput; // set in setupCueEditor()
let btnTabAudio; // set in setupCueEditor()
let syncOffsetSlider; // set in setupCueEditor()
let preDropToggle; // set in setupCueEditor()
export let _settingsStorage; // set in setupCueEditor()
// Show the CFG values in the controls (after a reload or a loaded preset)
export function syncSettingsUI() {
  if (syncOffsetSlider) syncOffsetSlider.value = String(CFG.syncOffsetMs || 0);
  const lbl = document.getElementById('val-sync-offset');
  if (lbl) lbl.textContent = `${CFG.syncOffsetMs > 0 ? '+' : ''}${CFG.syncOffsetMs || 0} ms`;
  if (preDropToggle) preDropToggle.checked = CFG.preDropBlackout !== false;
  const cf = document.getElementById('param-crossfade');
  if (cf) cf.checked = CFG.crossfade !== false;
  const cfs = document.getElementById('param-crossfade-sec');
  if (cfs) cfs.value = String(CFG.crossfadeSec || 6);
  if (typeof syncPerformanceUI === 'function') syncPerformanceUI();
}
// ── Cue list UI (Studio tab) ───────────────────────────────────
let cueActionSel; // set in setupCueEditor()
let cueValueSel; // set in setupCueEditor()
let cueBeatsInput; // set in setupCueEditor()
export function fillCueValues() {
  if (!cueActionSel || !cueValueSel) return;
  const a = cueActionSel.value;
  cueValueSel.innerHTML = '';
  let opts = [];
  if (a === 'pattern') opts = [['auto', 'Auto'], ...ALL_PATTERN_NAMES.map(k => [k, k]),
                               ...appState.customPatterns.map(p => [CUSTOM_PREFIX + p.id, '★ ' + p.name])];
  else if (a === 'color') opts = [['auto', 'Auto'], ...Object.entries(CUE_COLORS).map(([n, h]) => [String(h), n])];
  else if (a === 'laser') opts = LAYER_PRESETS.map(([k, l]) => [k, l]);
  else if (EFFECT_CUE_VALUES[a]) opts = EFFECT_CUE_VALUES[a];
  for (const [v, l] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = l; cueValueSel.appendChild(o); }
  cueValueSel.style.display = opts.length ? '' : 'none';
  if (cueBeatsInput) cueBeatsInput.style.display = (a === 'blackout' || a === 'strobe') ? '' : 'none'; // laser presets hold until the next laser cue
}
function cueTimeLabel(t) { return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`; }
export function saveCues() {
  if (appState.songMap && appState.songMap.cacheKey) putCachedAnalysis(appState.songMap.cacheKey, appState.songMap).catch(() => {});
  saveShowNow();
  renderCueList();
  appState.waveformValid = false;
  updateTimeline();
}
export function renderCueList() {
  const list = document.getElementById('cue-list');
  if (!list) return;
  list.innerHTML = '';
  const cues = (appState.songMap && appState.songMap.cues) || [];
  if (!cues.length) { list.textContent = 'Noch keine Cues. Song abspielen, Aktion wählen, „Cue am Abspielkopf“.'; list.style.color = '#777'; return; }
  list.style.color = '';
  for (const c of cues) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; gap:6px; align-items:center; background:rgba(255,255,255,0.04); padding:2px 6px; border-radius:4px;';
    const colorName = c.action === 'color' ? (Object.entries(CUE_COLORS).find(([, h]) => String(h) === String(c.value))?.[0] || c.value) : c.value;
    const extra = (c.action === 'blackout' || c.action === 'strobe') ? ` · ${c.beats} Beats`
      : c.action === 'laser' ? ` · ${describeLayer(c.value)}${c.beats ? ` · ${c.beats} Beats` : ''}`
      : (c.value != null ? ` · ${colorName}` : '');
    const txt = document.createElement('span');
    txt.style.flex = '1';
    txt.textContent = `${cueTimeLabel(c.time)}  ${CUE_LABELS[c.action] || c.action}${extra}`;
    txt.style.cursor = 'pointer';
    txt.title = 'Zum Cue springen';
    txt.addEventListener('click', () => seekTo(Math.max(0, c.time - 2)));
    const del = document.createElement('button');
    del.textContent = '✕'; del.className = 'tl-btn'; del.style.padding = '0 6px';
    del.addEventListener('click', () => { appState.songMap.cues = removeCue(appState.songMap.cues, c.id); saveCues(); });
    row.append(txt, del);
    list.appendChild(row);
  }
}
export function seekTo(time) {
  if (!appState.audioBuffer) return;
  const wasPlaying = appState.playing;
  if (wasPlaying) togglePlay();
  appState.playbackStartOffset = Math.max(0, Math.min(time, appState.audioBuffer.duration - 0.1));
  if (wasPlaying) togglePlay();
  updateTimeline();
}
let btnFullscreen; // set in setupCueEditor()
// Keyboard shortcuts: assignable in the "?" overview (src/Shortcuts.js)
let shortcutBindings; // set in setupCueEditor()
let shortcutCapture = null; // action waiting for a new key in the overview
function runShortcut(action, down = true) {
  switch (action) {
    case 'playpause': if (down) togglePlay(); break;
    case 'fullscreen': if (down) toggleFullscreen(); break;
    case 'autocam': if (down) document.getElementById('param-autocam')?.click(); break;
    case 'tvmode': if (down) document.getElementById('param-tvmode')?.click(); break;
    case 'hideui': if (down) {
      const ui = document.getElementById('ui-container');
      if (ui) ui.style.display = ui.style.display === 'none' ? 'flex' : 'none';
    } break;
    case 'drop': if (down) handleRemoteCommand('drop'); break;
    case 'pyro': if (down) handleRemoteCommand('pyro'); break;
    case 'blackout': handleRemoteCommand('blackout', down); break;
    case 'strobe': handleRemoteCommand('strobe', down); break;
    case 'nextpattern': if (down) {
      const all = [...ALL_PATTERN_NAMES, ...appState.customPatterns.filter(p => p.id !== '__live__').map(p => CUSTOM_PREFIX + p.id)];
      const cur = showOverride.pattern || appState.livePatternNow;
      showOverride.pattern = all[(all.indexOf(cur) + 1) % all.length];
    } break;
    case 'autopattern': if (down) showOverride.pattern = null; break;
    case 'panic': if (down) { const p = features.get('panic'); if (p && p.toggle) p.toggle(); } break;
    case 'nextcue': case 'prevcue': if (down) jumpToCue(action === 'nextcue' ? 1 : -1); break;
    case 'help': if (down) toggleShortcutOverlay(); break;
  }
}
export function jumpToCue(dir) {
  const cues = (appState.songMap && appState.songMap.cues) || [];
  if (!cues.length) return;
  const now = appState.playing ? getSyncTime() : appState.playbackStartOffset;
  const sorted = cues.map(c => c.time).sort((a, b) => a - b);
  const t = dir > 0 ? sorted.find(x => x > now + 0.05) : [...sorted].reverse().find(x => x < now - 0.5);
  if (t !== undefined) seekTo(Math.max(0, t - 0.05));
}

function renderShortcutOverlay() {
  const box = document.getElementById('shortcut-overlay');
  if (!box) return;
  const list = box.querySelector('.sc-list');
  list.innerHTML = '';
  for (const [action, def] of Object.entries(SHORTCUT_ACTIONS)) {
    const row = document.createElement('div');
    row.className = 'sc-row';
    const name = document.createElement('span');
    name.textContent = def.label;
    const key = document.createElement('button');
    key.className = 'sc-key' + (shortcutCapture === action ? ' sc-wait' : '');
    key.textContent = shortcutCapture === action ? 'Taste drücken …' : (shortcutBindings[action] ? keyLabel(shortcutBindings[action]) : '—');
    key.title = 'Klicken und neue Taste drücken (Esc bricht ab)';
    key.addEventListener('click', () => { shortcutCapture = action; renderShortcutOverlay(); });
    row.append(name, key);
    list.appendChild(row);
  }
}
export function toggleShortcutOverlay(force) {
  let box = document.getElementById('shortcut-overlay');
  if (!box) {
    box = document.createElement('div');
    box.id = 'shortcut-overlay';
    box.innerHTML = '<div class="sc-card"><h3>⌨️ Tastenkürzel</h3><div class="sc-list"></div>' +
      '<div class="sc-foot"><button class="tl-btn" id="sc-reset">Standard</button><button class="tl-btn" id="sc-close">Schließen</button></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box) toggleShortcutOverlay(false); });
    box.querySelector('#sc-close').addEventListener('click', () => toggleShortcutOverlay(false));
    box.querySelector('#sc-reset').addEventListener('click', () => {
      shortcutBindings = defaultBindings(); saveBindings(localStorage, shortcutBindings); renderShortcutOverlay();
    });
    box.style.display = 'none';
  }
  const show = force !== undefined ? force : box.style.display === 'none';
  box.style.display = show ? 'flex' : 'none';
  shortcutCapture = null;
  if (show) renderShortcutOverlay();
}

export function setupCueEditor() {
    _gridBtn('btn-grid-earlier', () => { appState.songMap.beats = shiftBeatGrid(appState.songMap.beats, -0.01, appState.audioBuffer.duration, appState.songMap.hopSec); });
    _gridBtn('btn-grid-later',   () => { appState.songMap.beats = shiftBeatGrid(appState.songMap.beats, 0.01, appState.audioBuffer.duration, appState.songMap.hopSec); });
    _gridBtn('btn-grid-rotate',  () => { appState.songMap.beats = rotateDownbeat(appState.songMap.beats, 1, appState.songMap.hopSec); });
    _gridBtn('btn-grid-half',    () => { appState.songMap.beats = scaleBeatGrid(appState.songMap.beats, 0.5, appState.songMap.hopSec); });
    _gridBtn('btn-grid-double',  () => { appState.songMap.beats = scaleBeatGrid(appState.songMap.beats, 2, appState.songMap.hopSec); });
    _gridBtn('btn-tempo-hint',   () => {
      // automatically doubled → this button takes it back; otherwise it doubles
      appState.songMap.beats = scaleBeatGrid(appState.songMap.beats, appState.songMap.tempoAuto ? 0.5 : 2, appState.songMap.hopSec);
      appState.songMap.tempoHint = null; appState.songMap.tempoAuto = null;
    });
    _gridBtn('btn-grid-drop',    () => { toggleDropAt(appState.songMap.sections, appState.playing ? getSyncTime() : appState.playbackStartOffset); });
    btnLiveInput = document.getElementById('btn-live-input');
    if (btnLiveInput) btnLiveInput.addEventListener('click', () => {
      if (liveInputActive && liveInputKind === 'mic') stopLiveInput(); else startLiveInput('mic').catch(console.error);
    });
    btnTabAudio = document.getElementById('btn-tab-audio');
    if (btnTabAudio) btnTabAudio.addEventListener('click', () => {
      if (liveInputActive && liveInputKind === 'tab') stopLiveInput(); else startLiveInput('tab').catch(console.error);
    });
    syncOffsetSlider = document.getElementById('param-sync-offset');
    preDropToggle = document.getElementById('param-predrop-blackout');
    _settingsStorage = (typeof window !== 'undefined' && window.localStorage) ? window.localStorage : null;
    loadSettings(_settingsStorage, CFG);
    syncSettingsUI();
    if (syncOffsetSlider) syncOffsetSlider.addEventListener('input', e => {
      CFG.syncOffsetMs = +e.target.value;
      syncSettingsUI();
      saveSettings(_settingsStorage, CFG);
    });
    if (preDropToggle) preDropToggle.addEventListener('change', e => {
      CFG.preDropBlackout = e.target.checked;
      saveSettings(_settingsStorage, CFG);
    });
    document.getElementById('param-crossfade')?.addEventListener('change', e => { CFG.crossfade = e.target.checked; saveSettings(_settingsStorage, CFG); });
    document.getElementById('param-crossfade-sec')?.addEventListener('change', e => { CFG.crossfadeSec = +e.target.value; saveSettings(_settingsStorage, CFG); });
    cueActionSel = document.getElementById('cue-action');
    cueValueSel = document.getElementById('cue-value');
    cueBeatsInput = document.getElementById('cue-beats');
    if (cueActionSel) { cueActionSel.addEventListener('change', fillCueValues); fillCueValues(); }
    document.getElementById('btn-cue-add')?.addEventListener('click', () => {
      if (!appState.songMap || !appState.audioBuffer) return;
      let t = appState.playing ? getSyncTime() : appState.playbackStartOffset;
      // snap to the nearest beat so cues land in time
      if (appState.songMap.beats && appState.songMap.beats.length) {
        const i = Math.max(0, findBeatIndex(appState.songMap.beats, t));
        const cand = [appState.songMap.beats[i], appState.songMap.beats[i + 1]].filter(Boolean);
        t = cand.reduce((a, b) => Math.abs(b.time - t) < Math.abs(a.time - t) ? b : a).time;
      }
      const action = cueActionSel.value;
      const preset = action === 'laser' ? LAYER_PRESETS.find(p => p[0] === cueValueSel.value) : null;
      const value = preset ? { ...preset[2] } : (action === 'pattern' || action === 'color' || EFFECT_CUE_VALUES[action]) ? cueValueSel.value : null;
      const beats = Math.max(1, Math.min(64, +cueBeatsInput.value || 4));
      const cue = makeCue(t, action, value, beats);
      if (action === 'laser') cue.beats = null; // holds until the next laser cue
      appState.songMap.cues = addCue(appState.songMap.cues || [], cue);
      saveCues();
    });
    document.getElementById('btn-cue-clear')?.addEventListener('click', () => {
      if (!appState.songMap || !appState.songMap.cues || !appState.songMap.cues.length) return;
      if (!confirm('Alle Cues dieses Songs löschen?')) return;
      appState.songMap.cues = [];
      saveCues();
    });
    document.getElementById('btn-cue-export')?.addEventListener('click', () => {
      if (!appState.songMap) return;
      const data = JSON.stringify({ cues: appState.songMap.cues || [] }, null, 2);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      a.download = 'laserrave_cues.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    document.getElementById('btn-cue-import')?.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file || !appState.songMap) return;
      file.text().then(txt => {
        const parsed = JSON.parse(txt);
        appState.songMap.cues = sanitizeCues(Array.isArray(parsed) ? parsed : parsed.cues);
        saveCues();
      }).catch(err => alert('Cue-Datei konnte nicht gelesen werden: ' + err.message));
      e.target.value = '';
    });
    document.getElementById('btn-record').addEventListener('click', toggleRecording);
    btnFullscreen = document.getElementById('btn-fullscreen');
    if (btnFullscreen) btnFullscreen.addEventListener('click', toggleFullscreen);
    document.getElementById('canvas-container').addEventListener('dblclick', toggleFullscreen);
    shortcutBindings = loadBindings(typeof localStorage !== 'undefined' ? localStorage : null);
    window.addEventListener('keydown', (e) => {
      if (shortcutCapture) {
        e.preventDefault();
        if (e.key !== 'Escape') {
          shortcutBindings = assignKey(shortcutBindings, shortcutCapture, e.key);
          saveBindings(localStorage, shortcutBindings);
        }
        shortcutCapture = null;
        renderShortcutOverlay();
        return;
      }
      // Ignore if user is typing in an input
      const tag = document.activeElement && document.activeElement.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const action = actionForKey(shortcutBindings, e.key);
      if (!action) return;
      if (e.repeat && SHORTCUT_ACTIONS[action].hold) { e.preventDefault(); return; }
      if (e.key === ' ') e.preventDefault(); // no page scroll
      runShortcut(action, true);
    });
    window.addEventListener('keyup', (e) => {
      if (shortcutCapture) return;
      const action = actionForKey(shortcutBindings, e.key);
      if (action && SHORTCUT_ACTIONS[action].hold) runShortcut(action, false);
    });
    window.addEventListener('blur', () => { showOverride.blackout = false; showOverride.strobe = false; });
    document.getElementById('param-intensity').addEventListener('input', e => { CFG.intensity = +e.target.value; });
    document.getElementById('param-speed').addEventListener('input', e => { CFG.speed = +e.target.value; });
    document.getElementById('param-mh-intensity').addEventListener('input', e => { CFG.mhIntensity = +e.target.value; });
    document.getElementById('param-mh-speed').addEventListener('input', e => { CFG.mhSpeed = +e.target.value; });
    document.getElementById('param-spread').addEventListener('input', e => { CFG.spread = +e.target.value; });
    document.getElementById('param-thickness').addEventListener('input', e => { CFG.thickness = +e.target.value; });
    document.getElementById('param-tilt').addEventListener('input', e => { CFG.tilt = +e.target.value; });
    document.getElementById('param-theme').addEventListener('change', e => { CFG.theme = e.target.value; refreshLaserColors(); });
}
