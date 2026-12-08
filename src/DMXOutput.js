// Sends the show to real fixtures: builds DMX universes from the lasers and
// moving heads and streams them to the local Art-Net bridge over a WebSocket.

import { writeFixtures, encodeUniverseMessage, patchFixtures, pickEvenly, FIXTURE_PROFILES, DMX_CHANNELS } from './ArtNet.js';

export const DMX_DEFAULTS = {
    enabled: false,
    url: 'ws://localhost:7475',
    universe: 0,
    laserProfile: 'laser7',
    laserStart: 1,
    mhProfile: 'mh9',
    mhStart: 0,          // 0 = moving heads right after the lasers
    mhUniverse: -1,      // with mhStart: universe of the moving heads (-1 = same as lasers)
    maxLasers: 0,        // 0 = patch every laser of the scene
    maxHeads: 0,
    maxUniverses: 8,     // safety cap per frame
    panRange: 540,       // degrees the fixture's pan channel covers
    tiltRange: 270,
    rate: 30,            // universes per second
};

/**
 * Fills as many universes as the rig needs. Lasers start at
 * universe/laserStart, moving heads follow right after (or start at their own
 * universe/address). maxLasers / maxHeads limit how many fixtures are patched
 * (evenly spread over the virtual rig), for real rigs smaller than the scene.
 * @returns {Map<number, Uint8Array>} universe → 512 channels
 */
export function buildShowUniverses(lasers, heads, cfg) {
    const unis = new Map();
    const uni = n => { if (!unis.has(n)) unis.set(n, new Uint8Array(DMX_CHANNELS)); return unis.get(n); };
    const put = (fixtures, patch, profile) => {
        fixtures.forEach((f, k) => {
            const { universe, address } = patch[k];
            writeFixtures(uni(universe), [f], { startAddress: address, profile, panRange: cfg.panRange, tiltRange: cfg.tiltRange });
        });
    };
    const L = pickEvenly(lasers || [], cfg.maxLasers | 0);
    const H = pickEvenly(heads || [], cfg.maxHeads | 0);
    const lp = patchFixtures(L.length, { universe: cfg.universe, startAddress: cfg.laserStart, profile: cfg.laserProfile });
    put(L, lp, cfg.laserProfile);
    if (H.length) {
        const start = buildHeadStart(lp, cfg);
        const hp = patchFixtures(H.length, { universe: start.universe, startAddress: start.address, profile: cfg.mhProfile });
        put(H, hp, cfg.mhProfile);
    }
    if (!unis.size) uni(cfg.universe | 0);
    return unis;
}

/** First universe only (kept for callers that drive a single universe). */
export function buildShowUniverse(lasers, heads, cfg) {
    return buildShowUniverses(lasers, heads, cfg).get(cfg.universe | 0) || new Uint8Array(DMX_CHANNELS);
}

/** Human summary of the patch, e.g. for the settings panel. */
export function describePatch(laserCount, headCount, cfg) {
    const nL = cfg.maxLasers > 0 ? Math.min(cfg.maxLasers, laserCount) : laserCount;
    const nH = cfg.maxHeads > 0 ? Math.min(cfg.maxHeads, headCount) : headCount;
    const lp = patchFixtures(nL, { universe: cfg.universe, startAddress: cfg.laserStart, profile: cfg.laserProfile });
    const fmt = (p, prof) => {
        if (!p.length) return '–';
        const w = (FIXTURE_PROFILES[prof] || FIXTURE_PROFILES.laser7).channels.length;
        const a = p[0], b = p[p.length - 1];
        return `U${a.universe}/${a.address} – U${b.universe}/${b.address + w - 1}`;
    };
    let hp = [];
    if (nH) {
        const start = buildHeadStart(lp, cfg);
        hp = patchFixtures(nH, { universe: start.universe, startAddress: start.address, profile: cfg.mhProfile });
    }
    const all = [...lp, ...hp];
    const universes = all.length ? new Set(all.map(p => p.universe)).size : 1;
    return { lasers: nL, heads: nH, laserRange: fmt(lp, cfg.laserProfile), headRange: fmt(hp, cfg.mhProfile), universes };
}

function buildHeadStart(lp, cfg) {
    if (cfg.mhStart > 0) return { universe: (cfg.mhUniverse ?? -1) >= 0 ? cfg.mhUniverse : cfg.universe, address: cfg.mhStart };
    if (lp.length) {
        const last = lp[lp.length - 1];
        return { universe: last.universe, address: last.address + (FIXTURE_PROFILES[cfg.laserProfile] || FIXTURE_PROFILES.laser7).channels.length };
    }
    return { universe: cfg.universe, address: cfg.laserStart };
}

export class DMXOutput {
    constructor(WebSocketImpl = (typeof WebSocket !== 'undefined' ? WebSocket : null)) {
        this.WS = WebSocketImpl;
        this.ws = null;
        this.url = '';
        this.state = 'off';      // off | connecting | connected | error
        this.target = '';
        this.lastSend = 0;
        this.sent = 0;
        this.onStatus = null;
        this._retryAt = 0;
    }

    _setState(s, detail = '') {
        if (this.state === s && !detail) return;
        this.state = s;
        if (this.onStatus) this.onStatus(s, detail || this.target);
    }

    connect(url) {
        if (!this.WS) { this._setState('error', 'WebSocket fehlt'); return; }
        if (this.ws && this.url === url && (this.state === 'connected' || this.state === 'connecting')) return;
        this.disconnect();
        this.url = url;
        this._setState('connecting');
        let ws;
        try { ws = new this.WS(url); } catch (e) { this._setState('error', e.message); this._retryAt = Date.now() + 3000; return; }
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => this._setState('connected');
        ws.onmessage = ev => {
            if (typeof ev.data !== 'string') return;
            try {
                const m = JSON.parse(ev.data);
                if (m.type === 'hello') { this.target = m.target || ''; this._setState('connected', this.target); }
            } catch (e) { /* ignore */ }
        };
        ws.onerror = () => this._setState('error', 'Bridge nicht erreichbar');
        ws.onclose = () => {
            if (this.ws === ws) { this.ws = null; if (this.state !== 'off') this._setState('error', 'Verbindung getrennt'); }
            this._retryAt = Date.now() + 3000;
        };
        this.ws = ws;
    }

    disconnect() {
        const ws = this.ws;
        this.ws = null;
        if (ws) { try { ws.onclose = null; ws.close(); } catch (e) { /* ignore */ } }
        this._setState('off');
    }

    /** Call every frame; sends at most cfg.rate universes per second. */
    update(nowMs, cfg, getFixtures) {
        if (!cfg.enabled) { if (this.state !== 'off') this.disconnect(); return false; }
        if (!this.ws) {
            if (nowMs >= this._retryAt || this.state === 'off') this.connect(cfg.url);
            return false;
        }
        if (this.state !== 'connected' || this.ws.readyState !== 1) return false;
        if (nowMs - this.lastSend < 1000 / Math.max(1, cfg.rate || 30)) return false;
        this.lastSend = nowMs;
        const { lasers, heads } = getFixtures();
        // Back off if the socket cannot keep up instead of queueing seconds of stale frames.
        if (this.ws.bufferedAmount > 64 * 1024) return false;
        const unis = buildShowUniverses(lasers, heads, cfg);
        let n = 0;
        for (const [u, data] of unis) {
            if (n++ >= (cfg.maxUniverses || 8)) break;
            this.ws.send(encodeUniverseMessage(u, data));
        }
        this.lastUniverses = [...unis.keys()].slice(0, cfg.maxUniverses || 8);
        this.sent++;
        return true;
    }

    /** Sends an all-zero universe (blackout), e.g. when output is switched off. */
    blackout(universe = 0) {
        if (!this.ws || this.ws.readyState !== 1) return;
        const list = this.lastUniverses && this.lastUniverses.length ? this.lastUniverses : [universe];
        for (const u of list) this.ws.send(encodeUniverseMessage(u, new Uint8Array(DMX_CHANNELS)));
    }
}
