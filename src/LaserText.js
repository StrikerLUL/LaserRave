// ── Laser text: layout and timing ────────────────────────────────────────────
// Turns a text into laser strokes on the back wall and decides, per frame, how
// much of each stroke is lit. Replaces the old "galvo on a spring" simulation
// that crawled from point to point and never showed a full line of text.
//
//   const lay = layoutText('WELCOME TO THE RAVE', { width: 44, height: 14 });
//   const prog = strokeProgress(lay, 'write', { beats: 1.2, beatsToWrite: 2 });
//   // prog[i] in 0..1 = how much of lay.strokes[i] is drawn now
//
// Plain module (no three.js, no DOM) so it can be tested with node --test.

import { glyphFor } from './LaserTextFont.js';

export const LETTER_GAP = 0.24;
export const SPACE = 0.5;
export const LINE_HEIGHT = 1.6;

/** Write styles shown in the sidebar (value → German label). */
export const WRITE_STYLES = {
    write: 'Schreiben im Takt',
    words: 'Wort für Wort',
    instant: 'Sofort ganz',
    scroll: 'Lauftext',
};

function wordWidth(word) {
    let w = 0, n = 0;
    for (const ch of word) {
        const gl = glyphFor(ch);
        if (!gl) continue;
        w += gl.w + (n ? LETTER_GAP : 0);
        n++;
    }
    return w;
}

/** Splits words into at most maxLines lines of similar width (greedy). */
export function wrapWords(words, maxLines = 3) {
    if (!words.length) return [];
    const widths = words.map(wordWidth);
    const total = widths.reduce((a, b) => a + b, 0) + SPACE * (words.length - 1);
    // One line up to ~14 letters, then two, then three lines
    const lines = Math.max(1, Math.min(maxLines, words.length, Math.ceil(total / 10.5)));
    const target = total / lines;
    const out = [[]];
    let w = 0;
    words.forEach((word, i) => {
        const add = (out[out.length - 1].length ? SPACE : 0) + widths[i];
        if (out[out.length - 1].length && w + add / 2 > target && out.length < lines) {
            out.push([]);
            w = 0;
        }
        w += (out[out.length - 1].length ? SPACE : 0) + widths[i];
        out[out.length - 1].push(word);
    });
    return out;
}

/** Orders strokes for drawing: nearest next start, a stroke may be drawn backwards. */
export function orderStrokes(strokes) {
    const left = strokes.slice();
    const out = [];
    // start top left
    let px = Math.min(...left.flatMap(s => s.pts.map(p => p[0]))), py = 1;
    while (left.length) {
        let best = 0, bestD = Infinity, rev = false;
        for (let i = 0; i < left.length; i++) {
            const s = left[i].pts, a = s[0], b = s[s.length - 1];
            const da = (a[0] - px) ** 2 + (a[1] - py) ** 2 * 0.5;
            const db = (b[0] - px) ** 2 + (b[1] - py) ** 2 * 0.5;
            if (da < bestD) { bestD = da; best = i; rev = false; }
            if (db < bestD) { bestD = db; best = i; rev = true; }
        }
        const st = left.splice(best, 1)[0];
        if (rev) st.pts = st.pts.slice().reverse();
        out.push(st);
        const end = st.pts[st.pts.length - 1];
        px = end[0]; py = end[1];
    }
    return out;
}

function strokeLength(pts) {
    let l = 0;
    for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
}

function finish(strokes, words, maxLetter, width, height, scale) {
    // strokes are in font units, centered on 0; scale to the wall box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of strokes) for (const [x, y] of s.pts) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    if (!strokes.length) { minX = maxX = minY = maxY = 0; }
    const w = maxX - minX || 1, h = maxY - minY || 1;
    const k = Math.min(width / w, height / h, maxLetter) * scale;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    let total = 0;
    const wordLen = new Array(words).fill(0);
    for (const s of strokes) {
        s.pts = s.pts.map(([x, y]) => [(x - cx) * k, (y - cy) * k]);
        s.len = strokeLength(s.pts);
        s.start = total;
        total += s.len;
        s.wordStart = wordLen[s.word];
        wordLen[s.word] += s.len;
    }
    return { strokes, total, wordLen, words, letterHeight: k, width: w * k, height: h * k };
}

/**
 * Lays out text for the wall. width/height = box in world units; the letter
 * height never exceeds maxLetter (short words would be huge otherwise).
 * oneLine keeps everything on one line (Lauftext).
 * Returns { strokes: [{pts, word, letter, len, start, wordStart}], total, wordLen, words, letterHeight }.
 */
export function layoutText(text, { width = 44, height = 14, maxLetter = 4.2, scale = 1, oneLine = false } = {}) {
    const words = String(text || '').toUpperCase().split(/\s+/).filter(w => [...w].some(ch => glyphFor(ch)));
    const lines = oneLine ? (words.length ? [words] : []) : wrapWords(words, 3);
    const strokes = [];
    let wordIdx = 0, letterIdx = 0;
    lines.forEach((line, li) => {
        const lineW = line.reduce((a, w) => a + wordWidth(w), 0) + SPACE * (line.length - 1);
        let x = -lineW / 2;
        const y = -li * LINE_HEIGHT;
        const lineStrokes = [];
        for (const word of line) {
            let n = 0;
            for (const ch of word) {
                const gl = glyphFor(ch);
                if (!gl) continue;
                if (n) x += LETTER_GAP;
                for (const s of gl.s) lineStrokes.push({ pts: s.map(([px, py]) => [px + x, py + y]), word: wordIdx, letter: letterIdx });
                x += gl.w;
                n++;
                letterIdx++;
            }
            // order inside each word, so the beam writes left to right word by word
            const mine = lineStrokes.filter(s => s.word === wordIdx);
            strokes.push(...orderStrokes(mine));
            x += SPACE;
            wordIdx++;
        }
    });
    return finish(strokes, wordIdx, maxLetter, oneLine ? Infinity : width, height, scale);
}

/** Lays out SVG paths (already normalized to about -0.5..0.5) for the wall. */
export function layoutPaths(paths, { height = 14, scale = 1 } = {}) {
    const strokes = orderStrokes(paths.filter(p => p.length > 1).map(p => ({ pts: p.map(q => [q[0], q[1]]), word: 0, letter: 0 })));
    return finish(strokes, 1, Infinity, Infinity, height, scale);
}

const clamp01 = v => Math.max(0, Math.min(1, v));

/**
 * How much of each stroke is lit (0..1).
 *  write:   the whole text is written in `beatsToWrite` beats
 *  words:   one word per beat, each word written in half a beat
 *  instant / scroll: everything at once
 * `beats` = beats since the text appeared (may be fractional).
 */
export function strokeProgress(lay, style, { beats = 0, beatsToWrite = 2, beatsPerWord = 1 } = {}) {
    const out = new Float32Array(lay.strokes.length);
    if (style === 'instant' || style === 'scroll') { out.fill(1); return out; }
    if (style === 'words') {
        lay.strokes.forEach((s, i) => {
            const t = (beats - s.word * beatsPerWord) / (beatsPerWord * 0.5);
            const drawn = clamp01(t) * (lay.wordLen[s.word] || 0);
            out[i] = s.len > 0 ? clamp01((drawn - s.wordStart) / s.len) : (t >= 0 ? 1 : 0);
        });
        return out;
    }
    const drawn = clamp01(beats / Math.max(0.01, beatsToWrite)) * lay.total;
    lay.strokes.forEach((s, i) => { out[i] = s.len > 0 ? clamp01((drawn - s.start) / s.len) : 1; });
    return out;
}

/** Beats the write style takes for a text: short lines 2 beats, long ones 3. */
export function beatsToWrite(lay, tempo = 1) {
    const letters = lay.strokes.length ? lay.strokes[lay.strokes.length - 1].letter + 1 : 0;
    return (letters <= 12 ? 2 : 3) / Math.max(0.1, tempo);
}

/** True when every stroke is fully drawn. */
export function isComplete(progress) {
    for (const p of progress) if (p < 1) return false;
    return true;
}

/**
 * The visible part of a stroke: the points up to `frac` of its length.
 * Returns a list of [x, y] (at least 2 points when anything is visible).
 */
export function partialStroke(pts, len, frac) {
    if (frac >= 1) return pts;
    if (frac <= 0 || pts.length < 2) return [];
    let left = len * frac;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (seg >= left) {
            const t = seg > 0 ? left / seg : 1;
            out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
            return out;
        }
        left -= seg;
        out.push(pts[i]);
    }
    return out;
}

/**
 * Lauftext: x offset for a one-line layout that runs right to left through a
 * window of `windowWidth`, `speed` world units per second, looping.
 */
export function scrollOffset(lay, windowWidth, timeSec, speed = 9) {
    const span = windowWidth + lay.width;
    const s = ((timeSec * speed) % span + span) % span;
    return (windowWidth + lay.width) / 2 - s;
}

/** Clips a segment to |x| <= half; returns null when it is fully outside. */
export function clipSegment(x1, y1, x2, y2, half) {
    if ((x1 < -half && x2 < -half) || (x1 > half && x2 > half)) return null;
    const lerp = (x) => { const t = (x - x1) / (x2 - x1); return [x, y1 + (y2 - y1) * t]; };
    let a = [x1, y1], b = [x2, y2];
    if (a[0] < -half) a = lerp(-half); else if (a[0] > half) a = lerp(half);
    if (b[0] < -half) b = lerp(-half); else if (b[0] > half) b = lerp(half);
    return [a[0], a[1], b[0], b[1]];
}
