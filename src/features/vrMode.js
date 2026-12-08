// ── Feature: VR-Modus ────────────────────────────────────────────────────────
// With a VR headset (WebXR, e.g. Quest browser or SteamVR + Chrome/Edge) you
// stand in the crowd in front of the stage. The show keeps running as usual;
// in the headset it is drawn directly (without bloom, which is mono only).
// Pure helpers in src/VRView.js.

import { vrStandPoint, xrOffsetTransform } from '../VRView.js';

export const id = 'vr-mode';

export function init(host) {
    const doc = document;
    const renderer = host.renderer;
    const xr = typeof navigator !== 'undefined' ? navigator.xr : null;
    let session = null;

    const btn = doc.createElement('button');
    btn.id = 'btn-vr';
    btn.className = 'tl-btn';
    btn.textContent = '🥽 VR';
    btn.title = 'VR-Brille: mitten im Publikum stehen (WebXR)';
    btn.style.display = 'none';
    const bar = doc.getElementById('help-bar');
    const header = doc.querySelector('#ui-container header') || doc.querySelector('header');
    if (bar) bar.appendChild(btn); else if (header) header.appendChild(btn);

    let supported = false;
    if (xr && xr.isSessionSupported && renderer && renderer.xr) {
        xr.isSessionSupported('immersive-vr').then(ok => {
            supported = !!ok;
            btn.style.display = ok ? '' : 'none';
        }).catch(() => {});
    }

    async function enter() {
        if (session || !xr) return false;
        try {
            const s = await xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
            renderer.xr.enabled = true;
            renderer.xr.setReferenceSpaceType('local-floor');
            await renderer.xr.setSession(s);
            session = s;
            // Put the viewer into the audience, facing the stage.
            const spot = vrStandPoint(host.CFG.stagePreset);
            const base = renderer.xr.getReferenceSpace();
            if (base && typeof XRRigidTransform !== 'undefined' && renderer.xr.setReferenceSpace) {
                const t = xrOffsetTransform(spot);
                renderer.xr.setReferenceSpace(base.getOffsetReferenceSpace(new XRRigidTransform(t.position, t.orientation)));
            }
            s.addEventListener('end', () => { session = null; renderer.xr.enabled = false; btn.textContent = '🥽 VR'; });
            btn.textContent = '🥽 VR beenden';
            return true;
        } catch (e) {
            console.warn('[VR]', e);
            btn.textContent = '🥽 VR (nicht verfügbar)';
            setTimeout(() => { btn.textContent = '🥽 VR'; }, 2500);
            return false;
        }
    }
    function exit() { if (session) session.end().catch(() => {}); }
    btn.addEventListener('click', () => (session ? exit() : enter()));

    return { enter, exit, get active() { return !!session; }, get supported() { return supported; } };
}
