// ── Feature: Pyro zünden ─────────────────────────────────────────────────────
// A "Zünden" button in the Pyrotechnik section (the key P does the same) fires all
// flames and spark fountains once, independent of the music. Switches pyro on
// if it was off. Useful to test the pyro without waiting for a drop.

export const id = 'pyroControls';

export function init(host) {
    if (!host.pyro || typeof document === 'undefined') return;
    const doc = document;
    const toggle = doc.getElementById('param-pyro');
    const grid = toggle && toggle.closest('.controls-grid');
    if (!grid || doc.getElementById('btn-pyro-fire')) return;

    const btn = doc.createElement('button');
    btn.id = 'btn-pyro-fire';
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = 'Zünden';
    btn.title = 'Alle Flammen und Funken einmal zünden (Taste P), auch ohne Musik';
    const label = toggle.closest('label');
    if (label && label.nextSibling) grid.insertBefore(btn, label.nextSibling);
    else grid.appendChild(btn);

    btn.addEventListener('click', () => host.pyro.fire(1.5));

    // The key P already goes through the shortcut table (Shortcuts.js, 'pyro')
    // to handleRemoteCommand('pyro'), which now fires too.
}
