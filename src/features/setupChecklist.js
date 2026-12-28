// ── Feature: setup checklist ─────────────────────────────────────────────────
// A "🧰 Checkliste" button in the header opens a panel that shows what still has
// to be started, installed or allowed (bridge, Ableton Link module, MIDI, phone
// remote …), with the command to copy. The checks themselves are in
// src/SetupChecks.js.

import { evaluateChecks, openCount, STATUS_ICON } from '../SetupChecks.js';
import { loadSafety } from '../LaserSafety.js';
import { createSpotifyAuth, redirectUri } from '../SpotifyAuth.js';

export const id = 'setup-checklist';

const SYNC_KEY = 'laserrave.sync.v1';

/** Asks the bridge for its hello message; resolves {state, link, linkModule, linkData}. */
export function probeBridge(url, { WebSocketImpl = (typeof WebSocket !== 'undefined' ? WebSocket : null), timeoutMs = 1500, linkWaitMs = 1200 } = {}) {
    return new Promise(resolve => {
        if (!WebSocketImpl || !url) { resolve({ state: 'down' }); return; }
        let ws, done = false;
        const res = { state: 'down', link: null, linkModule: null, linkData: false };
        const finish = () => { if (done) return; done = true; clearTimeout(timer); try { ws && ws.close(); } catch (_) {} resolve(res); };
        let timer = setTimeout(finish, timeoutMs);
        try { ws = new WebSocketImpl(url); } catch (_) { finish(); return; }
        ws.onmessage = e => {
            if (typeof e.data !== 'string') return;
            let m; try { m = JSON.parse(e.data); } catch (_) { return; }
            if (m.type === 'hello') {
                res.state = 'ok';
                res.link = m.link === true ? true : (m.link === false ? false : null);
                if (!res.link) { finish(); return; }
                clearTimeout(timer); timer = setTimeout(finish, linkWaitMs); // wait for link data / unavailable
            } else if (m.type === 'link-unavailable') { res.linkModule = false; finish(); }
            else if (m.type === 'link') { res.linkModule = true; res.linkData = true; finish(); }
        };
        ws.onerror = () => finish();
        ws.onclose = () => finish();
    });
}

function hasWebGL2() {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch (_) { return false; }
}

async function midiPermission() {
    try {
        if (!navigator.permissions || !navigator.permissions.query) return 'prompt';
        return (await navigator.permissions.query({ name: 'midi', sysex: false })).state;
    } catch (_) { return 'prompt'; }
}

export function init(host) {
    const { CFG } = host;
    const doc = document;
    let checks = [];

    // ── UI ──
    const overlay = doc.createElement('div');
    overlay.id = 'setup-overlay';
    overlay.style.cssText = 'display:none; position:fixed; inset:0; z-index:1060; background:rgba(0,0,0,0.75); backdrop-filter:blur(8px); align-items:center; justify-content:center;';
    const panel = doc.createElement('div');
    panel.style.cssText = 'background:rgba(15,18,28,0.97); border:1px solid var(--accent, #00ffcc); border-radius:12px; padding:1.2rem; width:620px; max-width:92vw; max-height:85vh; overflow-y:auto; color:#eee; font-size:0.85rem;';
    panel.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.6rem;">
        <h2 style="margin:0; font-size:1.1rem; color:var(--accent, #00ffcc);">🧰 Einrichtung: Checkliste</h2>
        <div style="display:flex; gap:6px;">
          <button id="btn-setup-recheck" class="tl-btn">↻ Neu prüfen</button>
          <button id="btn-setup-close" class="tl-btn">✕</button>
        </div>
      </div>
      <div style="color:#aaa; font-size:0.75rem; margin-bottom:0.6rem;">⚠️ = noch zu erledigen für etwas, das du eingeschaltet hast · ➖ = nur für Extras · ⛔ = geht in diesem Browser nicht</div>
      <div id="setup-list" style="display:flex; flex-direction:column; gap:8px;"></div>`;
    overlay.appendChild(panel);
    doc.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    panel.querySelector('#btn-setup-close').addEventListener('click', () => close());
    panel.querySelector('#btn-setup-recheck').addEventListener('click', () => refresh());
    const listEl = panel.querySelector('#setup-list');

    const btn = doc.createElement('button');
    btn.id = 'btn-setup-checklist';
    btn.className = 'tl-btn';
    btn.title = 'Was muss noch gestartet, installiert oder erlaubt werden?';
    btn.textContent = 'Checkliste';
    btn.addEventListener('click', () => open());
    const bar = doc.getElementById('help-bar');
    const header = doc.querySelector('#ui-container header') || doc.querySelector('header');
    if (bar) bar.appendChild(btn); else if (header) header.appendChild(btn);

    function open() { overlay.style.display = 'flex'; refresh(); }
    function close() { overlay.style.display = 'none'; }
    doc.addEventListener('keydown', e => { if (e.key === 'Escape' && overlay.style.display === 'flex') close(); });

    function render() {
        listEl.innerHTML = '';
        for (const c of checks) {
            const row = doc.createElement('div');
            row.className = 'setup-item setup-' + c.status;
            row.dataset.check = c.id;
            row.style.cssText = 'border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:0.5rem 0.7rem; background:' +
                (c.status === 'todo' ? 'rgba(255,170,0,0.08)' : c.status === 'ok' ? 'rgba(0,255,150,0.04)' : 'rgba(255,255,255,0.03)') + ';';
            const title = doc.createElement('div');
            title.style.cssText = 'font-weight:600;';
            title.textContent = `${STATUS_ICON[c.status]} ${c.title}`;
            const detail = doc.createElement('div');
            detail.style.cssText = 'color:#bbb; font-size:0.78rem; margin-top:2px;';
            detail.textContent = c.detail;
            row.append(title, detail);
            if (c.how) {
                const how = doc.createElement('div');
                how.style.cssText = 'font-size:0.78rem; margin-top:4px; color:#eee;';
                how.textContent = '→ ' + c.how;
                row.appendChild(how);
            }
            if (c.cmd) {
                const line = doc.createElement('div');
                line.style.cssText = 'display:flex; gap:6px; align-items:center; margin-top:4px;';
                const code = doc.createElement('code');
                code.textContent = c.cmd;
                code.style.cssText = 'flex:1; background:#000; padding:3px 6px; border-radius:4px; font-size:0.78rem;';
                const copy = doc.createElement('button');
                copy.className = 'tl-btn'; copy.textContent = '📋 Kopieren';
                copy.addEventListener('click', async () => {
                    try { await navigator.clipboard.writeText(c.cmd); copy.textContent = '✓ Kopiert'; } catch (_) { copy.textContent = 'Markieren + Strg+C'; }
                    setTimeout(() => { copy.textContent = '📋 Kopieren'; }, 1500);
                });
                line.append(code, copy);
                row.appendChild(line);
            }
            if (c.id === 'storage' && c.status === 'optional' && navigator.storage && navigator.storage.persist) {
                const p = doc.createElement('button');
                p.className = 'tl-btn'; p.textContent = '🔒 Dauerhaft speichern'; p.style.marginTop = '4px';
                p.addEventListener('click', async () => { await navigator.storage.persist().catch(() => false); refresh(); });
                row.appendChild(p);
            }
            listEl.appendChild(row);
        }
        const n = openCount(checks);
        btn.textContent = n ? `Checkliste (${n})` : 'Checkliste';
        btn.classList.toggle('setup-has-todo', n > 0);
    }

    async function gather({ probe = true } = {}) {
        let sync = {};
        try { sync = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}'); } catch (_) {}
        const mm = host.midiManager;
        const midi = { supported: typeof navigator !== 'undefined' && !!navigator.requestMIDIAccess };
        if (midi.supported) {
            midi.permission = mm && mm.midiAccess ? 'granted' : await midiPermission();
            if (mm && mm.midiAccess) { midi.inputs = mm.midiAccess.inputs.size; midi.outputs = mm.midiAccess.outputs.size; }
        }
        const dmx = CFG.dmx || {};
        const bridgeUrl = (dmx.url || sync.linkUrl || 'ws://localhost:7475').trim();
        const needBridge = !!(dmx.enabled || sync.link);
        let bridge = { state: 'unknown' };
        if (probe) bridge = await probeBridge(bridgeUrl);
        let persisted = false;
        try { persisted = !!(navigator.storage && navigator.storage.persisted && await navigator.storage.persisted()); } catch (_) {}
        return {
            webgl2: hasWebGL2(),
            songLoaded: !!host.song.buffer() && !!host.song.map() && !host.song.map().isPlaceholder,
            outputLatency: host.outputLatency ? host.outputLatency() : 0,
            dmxEnabled: !!dmx.enabled, safetyEnabled: loadSafety(typeof localStorage !== 'undefined' ? localStorage : null).enabled, linkEnabled: !!sync.link, bridgeUrl, needBridge, bridge,
            midi, midiNeeded: !!(sync.mtcIn || sync.clockOut || sync.mtcOut),
            remotes: host.remoteCount ? host.remoteCount() : 0,
            spotify: { ...createSpotifyAuth({ storage: localStorage }).state(), redirectUri: redirectUri(location, import.meta.env.BASE_URL) },
            webcodecs: typeof VideoEncoder !== 'undefined',
            indexedDB: typeof indexedDB !== 'undefined',
            persisted,
        };
    }

    let busy = false;
    async function refresh(opts) {
        if (busy) return checks;
        busy = true;
        try { checks = evaluateChecks(await gather(opts)); render(); } finally { busy = false; }
        return checks;
    }

    // Badge on start: quick check without probing the bridge unless it is needed
    setTimeout(() => {
        const dmxOn = CFG.dmx && CFG.dmx.enabled;
        let linkOn = false;
        try { linkOn = !!JSON.parse(localStorage.getItem(SYNC_KEY) || '{}').link; } catch (_) {}
        refresh({ probe: !!(dmxOn || linkOn) });
    }, 2500);

    return { open, close, refresh, get checks() { return checks; } };
}
