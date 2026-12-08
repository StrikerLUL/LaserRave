// ── Timecode & tempo sync with DJ software, DAWs and other devices ──────────
//
// In:  MIDI Timecode (MTC quarter frames) → LaserRave chases the song position
//      Ableton Link (through the bridge, see bridge/artnet-bridge.mjs --link)
//      MIDI clock in already lives in MIDIController.js (MidiClock)
// Out: MIDI clock (24 pulses per beat, follows the analysed beat grid) and MTC,
//      so lighting desks, DAWs or drum machines can follow LaserRave.
//
// Everything that decides *what* to send is pure and works on numbers, so it is
// covered by tests; the Web MIDI calls stay thin.

/** MTC rate code (bits 5–6 of the hours nibble) → frames per second. */
export const MTC_RATES = [24, 25, 29.97, 30];

export function mtcRateCode(fps) {
    if (fps >= 29.9 && fps < 29.99) return 2;
    if (fps === 30) return 3;
    if (fps === 25) return 1;
    return 0;
}

/** Splits seconds into whole MTC fields at a frame rate (drop frame ignored). */
export function secondsToMtcFields(sec, fps = 25) {
    const nominal = Math.round(fps);
    const totalFrames = Math.max(0, Math.floor(sec * fps + 1e-6));
    const frames = totalFrames % nominal;
    const totalSec = Math.floor(totalFrames / nominal);
    return {
        hours: Math.floor(totalSec / 3600) % 24,
        minutes: Math.floor(totalSec / 60) % 60,
        seconds: totalSec % 60,
        frames,
    };
}

export function mtcFieldsToSeconds({ hours = 0, minutes = 0, seconds = 0, frames = 0 }, fps = 25) {
    return hours * 3600 + minutes * 60 + seconds + frames / fps;
}

/** Data byte of quarter frame `piece` (0–7) for the given fields. */
export function quarterFrameByte(piece, fields, rateCode) {
    let nib;
    switch (piece) {
        case 0: nib = fields.frames & 0x0f; break;
        case 1: nib = (fields.frames >> 4) & 0x01; break;
        case 2: nib = fields.seconds & 0x0f; break;
        case 3: nib = (fields.seconds >> 4) & 0x03; break;
        case 4: nib = fields.minutes & 0x0f; break;
        case 5: nib = (fields.minutes >> 4) & 0x03; break;
        case 6: nib = fields.hours & 0x0f; break;
        default: nib = ((fields.hours >> 4) & 0x01) | ((rateCode & 0x03) << 1); break;
    }
    return (piece << 4) | nib;
}

/** All 8 quarter-frame messages that describe one position. */
export function encodeQuarterFrames(sec, fps = 25) {
    const f = secondsToMtcFields(sec, fps);
    const rc = mtcRateCode(fps);
    return Array.from({ length: 8 }, (_, p) => [0xF1, quarterFrameByte(p, f, rc)]);
}

/** Full-frame SysEx (sent on a jump; needs SysEx permission in the browser). */
export function encodeFullFrame(sec, fps = 25) {
    const f = secondsToMtcFields(sec, fps);
    return [0xF0, 0x7F, 0x7F, 0x01, 0x01, (mtcRateCode(fps) << 5) | f.hours, f.minutes, f.seconds, f.frames, 0xF7];
}

/**
 * Follows incoming MTC. A full position needs all 8 quarter frames (2 frames),
 * so the decoded time is the time of piece 0 plus 2 frames. Between updates
 * the position runs on with the wall clock.
 */
export class MtcDecoder {
    constructor() { this.reset(); }
    reset() {
        this.pieces = new Array(8).fill(null);
        this.lastPiece = -1;
        this.fps = 25;
        this.time = null;      // seconds at lastAt
        this.lastAt = -Infinity;
        this.lastQfAt = -Infinity;
        this.direction = 1;
    }
    /** @param {number} dataByte second byte of an 0xF1 message @param {number} now ms */
    handleQuarterFrame(dataByte, now) {
        const piece = (dataByte >> 4) & 0x07;
        const nib = dataByte & 0x0f;
        if (this.lastPiece >= 0) {
            if (piece === (this.lastPiece + 1) % 8) this.direction = 1;
            else if (piece === (this.lastPiece + 7) % 8) this.direction = -1;
        }
        this.lastPiece = piece;
        this.pieces[piece] = nib;
        this.lastQfAt = now;
        const done = this.direction > 0 ? piece === 7 : piece === 0;
        if (done && this.pieces.every(p => p !== null)) {
            const p = this.pieces;
            const rate = (p[7] >> 1) & 0x03;
            this.fps = MTC_RATES[rate];
            const fields = {
                frames: p[0] | ((p[1] & 0x01) << 4),
                seconds: p[2] | ((p[3] & 0x03) << 4),
                minutes: p[4] | ((p[5] & 0x03) << 4),
                hours: p[6] | ((p[7] & 0x01) << 4),
            };
            this.time = mtcFieldsToSeconds(fields, this.fps) + (this.direction > 0 ? 2 / this.fps : 0);
            this.lastAt = now;
            return this.time;
        }
        return null;
    }
    /** Full-frame SysEx [F0 7F 7F 01 01 hr mn sc fr F7] → position (a locate, not running). */
    handleFullFrame(data, now) {
        if (!data || data.length < 10 || data[0] !== 0xF0 || data[1] !== 0x7F || data[3] !== 0x01 || data[4] !== 0x01) return null;
        this.fps = MTC_RATES[(data[5] >> 5) & 0x03];
        this.time = mtcFieldsToSeconds({ hours: data[5] & 0x1f, minutes: data[6], seconds: data[7], frames: data[8] }, this.fps);
        this.lastAt = now;
        return this.time;
    }
    /** Quarter frames arrive while the master is rolling (about 100 per second). */
    isRunning(now) { return now - this.lastQfAt < 250 && this.time !== null; }
    getTime(now) {
        if (this.time === null) return null;
        if (!this.isRunning(now)) return this.time;
        return this.time + Math.max(0, now - this.lastAt) / 1000 * this.direction;
    }
}

/**
 * Decides whether the song should jump, start or stop to follow MTC.
 * @returns {{action:'none'|'seek'|'play'|'pause', time?:number}}
 */
export function chaseDecision({ mtcTime, mtcRunning, songTime, playing, duration, offset = 0, tolerance = 0.12 }) {
    if (mtcTime == null) return { action: 'none' };
    const target = mtcTime + offset;
    if (!mtcRunning) return playing ? { action: 'pause' } : { action: 'none' };
    if (target < 0 || (duration && target >= duration)) return playing ? { action: 'pause' } : { action: 'none' };
    if (!playing) return { action: 'play', time: target };
    if (Math.abs(target - songTime) > tolerance) return { action: 'seek', time: target };
    return { action: 'none' };
}

/**
 * Plans MIDI clock pulses (0xF8) with exact timestamps for the next
 * `lookaheadMs`, from the current beat phase and tempo. Web MIDI's
 * output.send(data, timestamp) then sends them on time, independent of the
 * frame rate. `state.next` is the next pulse number (24 per beat).
 * A jump in the phase (seek, new song) restarts the count.
 */
export function planClockPulses(state, phase, bpm, nowMs, lookaheadMs = 60) {
    const out = [];
    if (!(bpm > 0) || !Number.isFinite(phase)) return out;
    const pulseMs = 60000 / bpm / 24;
    const cur = phase * 24;
    if (state.next == null || state.next < cur - 6 || state.next > cur + 30) {
        state.next = Math.ceil(cur);
        state.jumped = true;
    }
    const until = nowMs + lookaheadMs;
    for (let guard = 0; guard < 96; guard++) {
        const ts = nowMs + (state.next - cur) * pulseMs;
        if (ts > until) break;
        out.push(Math.max(nowMs, ts));
        state.next++;
    }
    return out;
}

/** Song Position Pointer (in 16th notes) for a beat position, sent on a jump. */
export function songPositionPointer(beat) {
    const sixteenths = Math.max(0, Math.min(16383, Math.floor(beat * 4)));
    return [0xF2, sixteenths & 0x7f, (sixteenths >> 7) & 0x7f];
}

/**
 * Plans MTC quarter frames for the next `lookaheadMs`. Quarter frame n (4 per
 * frame) carries piece n % 8 of the position at the start of its 8-piece cycle.
 */
export function planMtcQuarterFrames(state, songTime, nowMs, fps = 25, lookaheadMs = 60) {
    const out = [];
    if (!Number.isFinite(songTime)) return out;
    const qfMs = 1000 / fps / 4;
    const cur = songTime * fps * 4;
    if (state.next == null || state.next < cur - 8 || state.next > cur + 16) {
        state.next = Math.ceil(cur / 8) * 8; // restart on a cycle boundary
        state.jumped = true;
    }
    const until = nowMs + lookaheadMs;
    const rc = mtcRateCode(fps);
    for (let guard = 0; guard < 64; guard++) {
        const ts = nowMs + (state.next - cur) * qfMs;
        if (ts > until) break;
        const cycleStart = Math.floor(state.next / 8) * 8;
        const fields = secondsToMtcFields(cycleStart / 4 / fps, fps);
        out.push({ ts: Math.max(nowMs, ts), data: [0xF1, quarterFrameByte(state.next % 8, fields, rc)] });
        state.next++;
    }
    return out;
}

/**
 * Ableton Link through the bridge: the bridge sends {type:'link', bpm, beat,
 * phase, peers} about 30 times a second. Same shape as MidiClock (isActive,
 * getPhase, bpm), so the live beat code can use either.
 */
export class LinkFollower {
    constructor() { this.bpm = 0; this.beat = 0; this.at = -Infinity; this.peers = 0; this.quantum = 4; }
    handle(msg, now) {
        if (!msg || msg.type !== 'link' || !(msg.bpm > 0)) return false;
        this.bpm = +msg.bpm; this.beat = +msg.beat || 0; this.at = now;
        this.peers = msg.peers | 0;
        if (msg.quantum > 0) this.quantum = +msg.quantum;
        return true;
    }
    isActive(now) { return now - this.at < 1000 && this.bpm > 0; }
    getPhase(now) { return this.beat + Math.max(0, now - this.at) / (60000 / this.bpm); }
}

/** Small WebSocket client for the bridge's Link messages. */
export class LinkClient {
    constructor(follower, { WebSocketImpl = (typeof WebSocket !== 'undefined' ? WebSocket : null), now = () => performance.now() } = {}) {
        this.follower = follower; this.WS = WebSocketImpl; this.now = now;
        this.ws = null; this.url = ''; this.status = 'off'; this.onStatus = null; this._retry = null;
    }
    connect(url) {
        this.disconnect();
        if (!this.WS || !url) return;
        this.url = url; this._open();
    }
    _open() {
        let ws;
        try { ws = new this.WS(this.url); } catch (_) { this._setStatus('error'); return; }
        this.ws = ws;
        this._setStatus('connecting');
        ws.onopen = () => this._setStatus('connected');
        ws.onmessage = e => {
            if (typeof e.data !== 'string') return;
            let msg; try { msg = JSON.parse(e.data); } catch (_) { return; }
            if (msg.type === 'link') { this.follower.handle(msg, this.now()); if (this.status !== 'link') this._setStatus('link'); }
            else if (msg.type === 'link-unavailable') this._setStatus('no-link');
        };
        ws.onclose = () => {
            if (this.ws !== ws) return;
            this.ws = null; this._setStatus('reconnecting');
            this._retry = setTimeout(() => { this._retry = null; if (this.url) this._open(); }, 3000);
        };
        ws.onerror = () => {};
    }
    /** Ask the Link session to change tempo (e.g. to the analysed song's BPM). */
    setTempo(bpm) {
        if (this.ws && this.ws.readyState === 1 && bpm > 0) this.ws.send(JSON.stringify({ type: 'link-tempo', bpm }));
    }
    disconnect() {
        this.url = '';
        if (this._retry) { clearTimeout(this._retry); this._retry = null; }
        if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch (_) {} }
        this._setStatus('off');
    }
    _setStatus(s) { this.status = s; if (this.onStatus) try { this.onStatus(s); } catch (_) {} }
}
