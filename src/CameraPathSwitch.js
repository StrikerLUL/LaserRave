// The „Kamerafahrt abspielen“ switch (#param-campath, built by
// src/features/showTools.js) for features that put a camera path on a song.

const SWITCH_ID = 'param-campath';

/** Turns the camera path on or off; also refreshes its point list. */
export function setCameraPathPlaying(doc, on) {
    const box = doc.getElementById(SWITCH_ID);
    if (!box) return;
    box.checked = !!on;
    box.dispatchEvent(new Event('change'));
}

/** Calls fn(on) now and whenever the switch changes. The switch may be built later. */
export function watchCameraPathSwitch(doc, fn) {
    doc.addEventListener('change', e => { if (e.target && e.target.id === SWITCH_ID) fn(e.target.checked); }, true);
    const box = doc.getElementById(SWITCH_ID);
    fn(!!(box && box.checked));
}
