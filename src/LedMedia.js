// ── Own pictures, videos and logo on the LED walls ───────────────────────────
// Pure logic + drawing (tests/ledMedia.test.js). UI, storage and the video
// elements: src/features/ledMedia.js.

export const MAX_MEDIA = 20;
export const MAX_MEDIA_BYTES = 200e6;   // one file
/** Bars one picture stays on the wall; videos stay twice as long. */
export const BARS_PER_PICTURE = 8;

/** 'image' | 'video' | null for a file the user picked. */
export function mediaKind(file) {
    const type = String((file && file.type) || '');
    if (type.startsWith('image/')) return 'image';
    if (type.startsWith('video/')) return 'video';
    const ext = String((file && file.name) || '').toLowerCase().split('.').pop();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'].includes(ext)) return 'image';
    if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
    return null;
}

/** Rectangle of a sw × sh picture in w × h: 'cover' fills it (crops), 'contain' shows all of it. */
export function fitRect(sw, sh, w, h, mode = 'cover', zoom = 1) {
    if (!(sw > 0) || !(sh > 0)) return { x: 0, y: 0, w, h };
    const k = (mode === 'contain' ? Math.min(w / sw, h / sh) : Math.max(w / sw, h / sh)) * zoom;
    const rw = sw * k, rh = sh * k;
    return { x: (w - rw) / 2, y: (h - rh) / 2, w: rw, h: rh };
}

/** Which of the files is on the wall at this beat (index), -1 without files. */
export function mediaAt(kinds, beat) {
    if (!kinds.length) return -1;
    const span = kinds.map(k => BARS_PER_PICTURE * 4 * (k === 'video' ? 2 : 1));
    const total = span.reduce((a, b) => a + b, 0);
    let b = ((beat % total) + total) % total;
    for (let i = 0; i < span.length; i++) { if (b < span[i]) return i; b -= span[i]; }
    return 0;
}

/** Full picture: slow zoom over its time, a small kick on every beat. */
export function drawMedia(ctx, w, h, media, s) {
    const bars = (((s.beat / 4) % BARS_PER_PICTURE) + BARS_PER_PICTURE) % BARS_PER_PICTURE;
    const zoom = media.kind === 'video' ? 1 : 1.02 + bars / BARS_PER_PICTURE * 0.08 + s.hit * (s.drop ? 0.05 : 0.015);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    const r = fitRect(media.width, media.height, w, h, 'cover', zoom);
    ctx.drawImage(media.el, r.x, r.y, r.w, r.h);
    if (media.kind === 'image' && s.drop && s.hit > 0.05) { // flash with the kick
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.min(0.35, s.hit * 0.35);
        ctx.drawImage(media.el, r.x, r.y, r.w, r.h);
    }
}

export const LOGO_PLACES = { mitte: 'In der Mitte', unten: 'Klein unten', ecke: 'Klein in der Ecke' };

/** Rectangle of the logo; it grows a little on every beat. */
export function logoRect(sw, sh, w, h, place = 'mitte', size = 1, hit = 0) {
    const share = (place === 'mitte' ? 0.62 : 0.24) * size * (1 + hit * 0.09);
    const r = fitRect(sw, sh, w * Math.min(0.96, share * 1.15), h * Math.min(0.96, share), 'contain');
    const pad = h * 0.05;
    if (place === 'ecke') return { x: w - r.w - pad, y: pad, w: r.w, h: r.h };
    return { x: (w - r.w) / 2, y: place === 'unten' ? h - r.h - pad : (h - r.h) / 2, w: r.w, h: r.h };
}
