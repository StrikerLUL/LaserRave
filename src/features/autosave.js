// ── Feature: Automatisch speichern ───────────────────────────────────────────
// Every few seconds (and when the tab is hidden or closed) the session is
// saved: scene look, stage layout, studio laser settings, an unsaved stage
// builder draft, and the loaded songs (files in IndexedDB). After a crash or
// reload a bar offers to bring everything back. Logic: src/Autosave.js.

import {
    AUTOSAVE_KEY, buildSnapshot, parseSnapshot, sameSession, hasContent, describeSnapshot,
    pickSongsToStore, storeSongFiles, loadSongFiles,
} from '../Autosave.js';

export const id = 'autosave';
const INTERVAL_MS = 5000;

export function init(host) {
    const doc = document;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    const previous = parseSnapshot(store && store.getItem(AUTOSAVE_KEY));
    let paused = false;      // until the user answered the restore bar
    let last = null;
    let lastSongs = '';
    let lastTick = 0;

    function snapshot() {
        const list = host.playlist.get();
        return buildSnapshot({
            cfg: host.CFG,
            layout: host.stage.getLayout(),
            lasers: host.stage.getLaserOverrides(),
            builderDraft: host.stage.builderDraft ? host.stage.builderDraft() : null,
            songs: list.map(i => i.name),
            current: host.playlist.index(),
            position: host.song.position(),
        });
    }

    function save() {
        if (paused || !store) return false;
        const snap = snapshot();
        if (sameSession(snap, last)) return false;
        last = snap;
        try { store.setItem(AUTOSAVE_KEY, JSON.stringify(snap)); } catch (_) { return false; }
        const names = snap.songs.join('\n');
        if (names !== lastSongs) {
            lastSongs = names;
            storeSongFiles(pickSongsToStore(host.playlist.get())).catch(() => {});
        }
        return true;
    }

    async function restore(s) {
        if (s.scene && Object.keys(s.scene).length) host.stage.applyCfg(s.scene, s.layout);
        if (s.lasers.length) host.stage.applyLaserOverrides(s.lasers);
        if (s.builderDraft && host.stage.setBuilderDraft) host.stage.setBuilderDraft(s.builderDraft);
        if (s.songs.length) {
            let files = [];
            try { files = await loadSongFiles(s.songs); } catch (_) {}
            if (files.length) {
                const items = files.map(f => ({ file: f.file, name: f.name, audioBuffer: null, songMap: null }));
                await host.playlist.set(items, false);
                const name = s.songs[s.current] || s.songs[0];
                const idx = Math.max(0, items.findIndex(i => i.name === name));
                await host.playlist.play(idx);
                await host.song.pause();
                if (s.position > 0) host.song.seek(s.position);
            }
            return files.length;
        }
        return 0;
    }

    // ── Restore bar ──
    let bar = null;
    if (hasContent(previous)) {
        paused = true;
        bar = doc.createElement('div');
        bar.id = 'autosave-bar';
        bar.style.cssText = 'position:fixed; left:50%; bottom:18px; transform:translateX(-50%); z-index:1500; background:rgba(15,18,28,0.97); border:1px solid var(--accent, #00ffcc); border-radius:10px; padding:0.6rem 0.8rem; color:#eee; font-size:0.85rem; display:flex; gap:8px; align-items:center; max-width:94vw;';
        const txt = doc.createElement('span');
        txt.textContent = '💾 ' + describeSnapshot(previous);
        const yes = doc.createElement('button');
        yes.id = 'btn-autosave-restore'; yes.className = 'tl-btn'; yes.textContent = 'Wiederherstellen';
        const no = doc.createElement('button');
        no.id = 'btn-autosave-discard'; no.className = 'tl-btn'; no.textContent = 'Verwerfen';
        bar.append(txt, yes, no);
        doc.body.appendChild(bar);
        const done = () => { bar.remove(); bar = null; paused = false; save(); };
        yes.addEventListener('click', async () => {
            yes.disabled = no.disabled = true;
            txt.textContent = '💾 Stelle wieder her …';
            try { await restore(previous); } catch (e) { console.warn('[Autosave]', e); }
            done();
        });
        no.addEventListener('click', done);
    }

    const flush = () => { try { save(); } catch (_) {} };
    doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') flush(); });
    window.addEventListener('pagehide', flush);

    return {
        save, restore, snapshot,
        get previous() { return previous; },
        frame(now) {
            if (now - lastTick < INTERVAL_MS) return;
            lastTick = now;
            flush();
        },
    };
}
