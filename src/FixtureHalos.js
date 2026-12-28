// ── Halos around the lamps: which lamp glows how much ────────────────────────
// Pure logic for src/features/fixtureHalos.js (tests/fixtureHalos.test.js).
// Input: lamps {pos, dir|null, color, isLaser, level?} (positions in metres).

const clamp01 = v => Math.min(1, Math.max(0, v));

/** 0 = the lamp shines past the camera, 1 = straight into the lens. */
export function facing(pos, dir, cam) {
    const x = cam.x - pos.x, y = cam.y - pos.y, z = cam.z - pos.z;
    const d = Math.hypot(x, y, z) || 1;
    return clamp01((x * dir.x + y * dir.y + z * dir.z) / d);
}

/** Flare of a lamp: only within a few degrees around the axis of the beam. */
export function flareOf(face, isLaser) {
    const c = isLaser ? 0.997 : 0.93;       // about 4° for a laser, 21° for a moving head
    const k = clamp01((face - c) / (1 - c));
    return k * k * (3 - 2 * k);
}

/**
 * Writes the visible halos into `out` (records are reused) and returns their number.
 * Beams of the same lamp (one laser has many) become one halo with the best angle.
 */
export function collectHalos(lamps, cam, { level = 1, max = 320 } = {}, out = []) {
    let n = 0, cur = null, last = null, before = null;
    const finish = () => {
        if (!cur) return;
        const peak = Math.max(cur.r, cur.g, cur.b);
        if (peak < 0.03) n--;   // dark lamp: no halo
        else {
            const base = cur.isLaser ? 1.7 : 2.6;
            // a tight row of lamps must not melt into one white bar
            const near = before && before.isLaser === cur.isLaser
                ? Math.hypot(cur.x - before.x, cur.y - before.y, cur.z - before.z) : Infinity;
            const room = Math.min(1, Math.max(0.3, near / 2.4));
            const gain = level * room * (0.45 + 0.55 * cur.face);
            before = cur;
            cur.size = base * (0.8 + 0.4 * Math.min(1, peak)) * (1 + cur.flare * 1.6) * (0.5 + 0.5 * room);
            const k = gain / (cur.isLaser ? peak + 1.2 : Math.max(1, peak));   // laser colours are brighter than 1 (HDR)
            cur.r *= k; cur.g *= k; cur.b *= k;
            cur.flare *= Math.min(1, peak) * Math.min(1.5, level);
        }
        cur = null;
    };
    for (const lamp of lamps) {
        const { pos, dir, color } = lamp;
        const same = cur && last && last.isLaser === lamp.isLaser
            && Math.abs(last.pos.x - pos.x) + Math.abs(last.pos.y - pos.y) + Math.abs(last.pos.z - pos.z) < 0.05;
        const face = dir ? facing(pos, dir, cam) : 0.6;
        const flare = dir ? flareOf(face, lamp.isLaser) : 0;
        const k = lamp.level === undefined ? 1 : lamp.level;
        if (same) {
            cur.r = Math.max(cur.r, color.r * k); cur.g = Math.max(cur.g, color.g * k); cur.b = Math.max(cur.b, color.b * k);
            cur.face = Math.max(cur.face, face); cur.flare = Math.max(cur.flare, flare);
            continue;
        }
        finish();
        if (n >= max) return n;
        cur = out[n] || (out[n] = {});
        n++;
        cur.x = pos.x; cur.y = pos.y; cur.z = pos.z;
        cur.r = color.r * k; cur.g = color.g * k; cur.b = color.b * k;
        cur.face = face; cur.flare = flare; cur.isLaser = !!lamp.isLaser;
        last = lamp;
    }
    finish();
    return n;
}
