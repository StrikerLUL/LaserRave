// ── Feature: Eigene Bilder, Videos und Logo auf der LED-Wand ─────────────────
// Upload in „Nebel & Leinwände“. The files stay in this browser (IndexedDB).
// Pictures and videos run as LED picture „Eigene Bilder & Videos“ (menu or
// „LED-Wand“ cue) and change every 8 bars; the logo lies over any picture and
// pulses with the beat. Logic: src/LedMedia.js, drawing also in LedVisuals.js

import { LOGO_PLACES, MAX_MEDIA, MAX_MEDIA_BYTES, logoRect, mediaAt, mediaKind } from '../LedMedia.js';
import { hitEnvelope } from '../LedVisuals.js';
import { button, extras, selectRow, setExtra, sliderRow, switchRow } from '../ExtrasUi.js';

export const id = 'led-media';

const DB = 'laserrave-led', STORE = 'files';

function db(mode, fn) {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const base = open.result, t = base.transaction(STORE, mode);
            const req = fn(t.objectStore(STORE));
            t.oncomplete = () => { base.close(); resolve(req && req.result); };
            t.onerror = t.onabort = () => { base.close(); reject(t.error); };
        };
    });
}

/** Loads a file into an <img> or a muted, looping <video>. */
function load(entry) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(entry.file);
        const fail = () => { URL.revokeObjectURL(url); reject(new Error(entry.name)); };
        const done = (el, width, height) => resolve({ ...entry, el, url, width: width || 512, height: height || 256 });
        if (entry.kind === 'video') {
            const v = document.createElement('video');
            Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'auto' });
            v.onloadeddata = () => { v.onloadeddata = v.onerror = null; done(v, v.videoWidth, v.videoHeight); };
            v.onerror = fail;
            v.src = url;
        } else {
            const img = new Image();
            img.onload = () => done(img, img.naturalWidth, img.naturalHeight);
            img.onerror = fail;
            img.src = url;
        }
    });
}

export function init(host) {
    const CFG = extras(host.CFG);
    const anchor = document.getElementById('param-screen-bright')?.closest('.control-group');
    if (!anchor) return {};

    let media = [], logo = null;
    const status = document.createElement('p');
    status.className = 'hint';
    status.setAttribute('role', 'status');
    status.hidden = true;
    const say = text => { status.textContent = text; status.hidden = !text; };
    const list = document.createElement('div');
    list.className = 'led-media-list';

    const picker = (accept, multiple, onFiles) => {
        const input = document.createElement('input');
        Object.assign(input, { type: 'file', accept, multiple, hidden: true });
        input.addEventListener('change', async () => { const files = [...input.files]; input.value = ''; await onFiles(files); });
        return input;
    };
    const pickMedia = picker('image/*,video/*', true, files => add(files, false));
    pickMedia.id = 'led-media-files';
    const pickLogo = picker('image/*', false, files => add(files.slice(0, 1), true));
    pickLogo.id = 'led-logo-file';

    async function add(files, isLogo) {
        const problems = [];
        let added = 0;
        for (const file of files) {
            const kind = mediaKind(file);
            if (!kind || (isLogo && kind !== 'image')) { problems.push(`„${file.name}“ ist kein Bild${isLogo ? '' : ' oder Video'}.`); continue; }
            if (file.size > MAX_MEDIA_BYTES) { problems.push(`„${file.name}“ ist größer als 200 MB.`); continue; }
            if (!isLogo && media.length >= MAX_MEDIA) { problems.push(`Mehr als ${MAX_MEDIA} Dateien gehen nicht.`); break; }
            const entry = { id: isLogo ? 'logo' : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, name: file.name, file, logo: isLogo, at: Date.now() + added };
            let item;
            try { item = await load(entry); } catch (_) { problems.push(`„${file.name}“ kann der Browser nicht öffnen.`); continue; }
            if (isLogo) { drop(logo); logo = item; } else media.push(item);
            added++;
            try { await db('readwrite', st => st.put(entry)); } catch (e) { problems.push(`„${file.name}“ bleibt nur bis zum Neuladen, der Speicher im Browser ist voll oder gesperrt.`); }
        }
        // the first own picture goes straight onto the wall
        if (added && !isLogo && media.length === added) choose('eigene');
        if (added && isLogo) setLogoOn(true);
        say(problems.join(' '));
        draw();
    }

    function drop(item) {
        if (!item) return;
        if (item.kind === 'video') { item.el.pause(); item.el.removeAttribute('src'); item.el.load(); }
        URL.revokeObjectURL(item.url);
    }
    function remove(item) {
        drop(item);
        if (item === logo) logo = null; else media = media.filter(m => m !== item);
        if (!media.length && CFG.ledVisual === 'eigene') choose('auto');
        db('readwrite', st => st.delete(item.id)).catch(() => {});
        draw();
    }
    function choose(value) {
        const sel = document.getElementById('param-led-visual');
        if (sel) { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); } else setExtra(CFG, 'ledVisual', value);
    }
    function setLogoOn(on) {
        const boxEl = document.getElementById('param-led-logo');
        if (boxEl && boxEl.checked !== on) { boxEl.checked = on; boxEl.dispatchEvent(new Event('change', { bubbles: true })); }
    }

    function draw() {
        list.replaceChildren(...[logo, ...media].filter(Boolean).map(item => {
            const row = document.createElement('div');
            row.className = 'led-media-row';
            const thumb = document.createElement('canvas');
            thumb.width = 64; thumb.height = 36;
            try { thumb.getContext('2d').drawImage(item.el, 0, 0, 64, 36); } catch (_) { /* no first frame yet */ }
            const name = document.createElement('span');
            name.textContent = (item === logo ? 'Logo: ' : item.kind === 'video' ? 'Video: ' : '') + item.name;
            name.title = item.name;
            row.append(thumb, name, button('✕', { cls: 'btn', title: `${item.name} entfernen`, onClick: () => remove(item) }));
            return row;
        }));
        logoOptions.hidden = !logo;
    }

    const box = document.createElement('details');
    box.className = 'more';
    box.id = 'led-media';
    const head = document.createElement('summary');
    head.textContent = 'Eigene Bilder, Videos und Logo';
    const btns = document.createElement('div');
    btns.className = 'btn-row';
    btns.append(
        button('Bilder / Videos', { id: 'btn-led-media', title: 'Eigene Bilder und Videos für die LED-Wände laden. Sie bleiben in diesem Browser.', onClick: () => pickMedia.click() }),
        button('Logo', { id: 'btn-led-logo', title: 'Ein Logo laden, am besten PNG oder SVG mit durchsichtigem Hintergrund', onClick: () => pickLogo.click() }),
    );
    const logoOptions = document.createElement('div');
    logoOptions.className = 'led-logo-options';
    logoOptions.append(
        switchRow(CFG, { id: 'param-led-logo', key: 'ledLogo', label: 'Logo zeigen', title: 'Das Logo liegt über dem LED-Bild und pulsiert im Takt.' }),
        selectRow(CFG, { id: 'param-led-logo-place', key: 'ledLogoPlace', label: 'Platz des Logos', options: LOGO_PLACES }),
        sliderRow(CFG, { id: 'param-led-logo-size', key: 'ledLogoSize', label: 'Größe des Logos', min: 0.4, max: 1.5, step: 0.05, format: v => Math.round(v * 100) + '%' }),
    );
    box.append(head, btns, pickMedia, pickLogo, list, logoOptions, status);
    anchor.after(box);
    draw();

    // files from the last visit
    db('readonly', st => st.getAll()).then(async saved => {
        for (const entry of (saved || []).sort((a, b) => a.at - b.at)) {
            try {
                const item = await load(entry);
                if (entry.logo) logo = item; else media.push(item);
            } catch (_) { /* unreadable file: skip it */ }
        }
        draw();
    }).catch(() => { /* private window: nothing stored */ });

    const current = () => media[mediaAt(media.map(m => m.kind), host.song.beatPhase())] || null;
    /** used by ledVisuals.js for the picture „Eigene Bilder & Videos“ */
    host.ledMedia = () => {
        const item = current();
        for (const m of media) {
            if (m.kind !== 'video') continue;
            const run = m === item && !host.offline();
            if (run && m.el.paused) m.el.play().catch(() => {});
            else if (!run && !m.el.paused) m.el.pause();
        }
        return item;
    };

    return {
        /** video export: every frame waits until the video shows the right picture */
        exportFrame(t) {
            const item = current();
            if (!item || item.kind !== 'video' || !(item.el.duration > 0)) return null;
            const want = t % item.el.duration;
            if (Math.abs(item.el.currentTime - want) < 0.004) return null;
            return new Promise(resolve => {
                const done = () => { clearTimeout(timer); item.el.removeEventListener('seeked', done); resolve(); };
                const timer = setTimeout(done, 1500); // a broken file must not stop the export
                item.el.addEventListener('seeked', done);
                item.el.currentTime = want;
            });
        },
        ledOverlay(ctx, w, h) {
            if (!logo || !CFG.ledLogo) return;
            const hit = host.song.playing() ? hitEnvelope(host.song.beatPhase()) : 0;
            const r = logoRect(logo.width, logo.height, w, h, CFG.ledLogoPlace, CFG.ledLogoSize, hit);
            ctx.save();
            if (CFG.ledLogoPlace === 'mitte') { // darker behind it, so it stands out from a busy picture
                ctx.fillStyle = 'rgba(0,0,0,0.45)';
                ctx.fillRect(0, 0, w, h);
            }
            ctx.shadowColor = '#ffffff';
            ctx.shadowBlur = 4 + hit * 22;
            ctx.drawImage(logo.el, r.x, r.y, r.w, r.h);
            ctx.restore();
        },
    };
}
