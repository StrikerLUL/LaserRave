// ── Feature: NOT-AUS (panic) ─────────────────────────────────────────────────
// A red button in the header (and the key X, changeable in ⌨️) makes
// everything dark at once: the simulation and the DMX output (all channels
// 0, sent right away). It stays dark until it is pressed again, also when the
// window loses focus (unlike the hold-to-blackout key).

export const id = 'panic';

export function init(host) {
    const doc = document;
    let active = false;

    const btn = doc.createElement('button');
    btn.id = 'btn-panic';
    btn.className = 'tl-btn';
    btn.title = 'NOT-AUS: alles sofort dunkel, auch echte Laser (Taste X). Nochmal drücken = wieder frei.';
    btn.style.cssText = 'background:#b00020; color:#fff; font-weight:700; border-color:#ff4d6d;';
    const bar = doc.getElementById('help-bar');
    const header = doc.querySelector('#ui-container header') || doc.querySelector('header');
    if (bar) bar.prepend(btn); else if (header) header.appendChild(btn);

    const banner = doc.createElement('div');
    banner.id = 'panic-banner';
    banner.textContent = '⛔ NOT-AUS aktiv: alles dunkel. Zum Freigeben X drücken oder hier klicken.';
    banner.style.cssText = 'display:none; position:fixed; top:0; left:0; right:0; z-index:2000; background:#b00020; color:#fff; text-align:center; font-weight:700; padding:6px; cursor:pointer;';
    banner.addEventListener('click', () => set(false));
    doc.body.appendChild(banner);

    function render() {
        btn.textContent = active ? '⛔ NOT-AUS aktiv' : '⛔ NOT-AUS';
        btn.style.boxShadow = active ? '0 0 12px #ff4d6d' : '';
        banner.style.display = active ? 'block' : 'none';
        doc.body.classList.toggle('panic-active', active);
    }

    function set(v) {
        active = !!v;
        if (active) {
            if (host.stopEffects) host.stopEffects();
            host.setBlackout(true);
            // send zeros right away instead of waiting for the next DMX frame
            const out = host.dmx && host.dmx.output;
            if (out) out.blackout((host.CFG.dmx && host.CFG.dmx.universe) | 0);
        } else {
            host.setBlackout(false);
        }
        render();
        return active;
    }

    btn.addEventListener('click', () => set(!active));
    render();

    return {
        toggle: () => set(!active),
        set,
        get active() { return active; },
        forceBlackout: () => active,
        dmxFixtures: ({ lasers, heads }) => {
            if (!active) return;
            for (const f of lasers) { f.intensity = 0; f.strobe = false; }
            for (const f of heads) { f.intensity = 0; f.strobe = false; }
        },
    };
}
