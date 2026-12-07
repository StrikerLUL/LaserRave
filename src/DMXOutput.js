// Sends the show to real fixtures: builds DMX universes from the lasers and
// moving heads and streams them to the local Art-Net bridge over a WebSocket.

import { writeFixtures, encodeUniverseMessage, DMX_CHANNELS } from './ArtNet.js';

export const DMX_DEFAULTS = {
    enabled: false,
    url: 'ws://localhost:7475',
    universe: 0,
    laserProfile: 'laser7',
    laserStart: 1,
    mhProfile: 'mh9',
    mhStart: 0,          // 0 = moving heads right after the lasers
    panRange: 540,       // degrees the fixture's pan channel covers
    tiltRange: 270,
    rate: 30,            // universes per second
};

/** Fills a fresh universe from laser and moving-head fixture lists. */
export function buildShowUniverse(lasers, heads, cfg) {
    const u = new Uint8Array(DMX_CHANNELS);
    const next = writeFixtures(u, lasers, {
        startAddress: cfg.laserStart, profile: cfg.laserProfile,
        panRange: cfg.panRange, tiltRange: cfg.tiltRange,
    });
    if (heads && heads.length) {
        writeFixtures(u, heads, {
            startAddress: cfg.mhStart > 0 ? cfg.mhStart : next, profile: cfg.mhProfile,
            panRange: cfg.panRange, tiltRange: cfg.tiltRange,
        });
    }
    return u;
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
        const data = buildShowUniverse(lasers, heads, cfg);
        // Back off if the socket cannot keep up instead of queueing seconds of stale frames.
        if (this.ws.bufferedAmount > 64 * 1024) return false;
        this.ws.send(encodeUniverseMessage(cfg.universe | 0, data));
        this.sent++;
        return true;
    }

    /** Sends an all-zero universe (blackout), e.g. when output is switched off. */
    blackout(universe = 0) {
        if (this.ws && this.ws.readyState === 1) this.ws.send(encodeUniverseMessage(universe, new Uint8Array(DMX_CHANNELS)));
    }
}
