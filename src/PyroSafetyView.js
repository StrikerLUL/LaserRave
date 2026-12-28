// ── Pyro safety in the stage editor: rings on the floor and a warning list ───
// Green ring = enough room, red ring + line = too close to something. The rules
// are in src/PyroSafety.js; src/StageBuilderController.js calls update().

import * as THREE from 'three';
import { checkPyroSafety, safetyReport, CROWD_LINE_Z } from './PyroSafety.js';

const OK = 0x2fe08a, BAD = 0xff3344;

export function createPyroSafetyView(group, panel, onPick = () => {}) {
    const root = new THREE.Group();
    root.name = 'pyro-safety';
    group.add(root);
    const mats = new Map();
    const mat = (color, opacity) => {
        const key = `${color}/${opacity}`;
        if (!mats.has(key)) mats.set(key, new THREE.MeshBasicMaterial({ color, opacity, transparent: true, side: THREE.DoubleSide, depthTest: false, fog: false }));
        return mats.get(key);
    };
    const disc = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
    const edge = new THREE.RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2);
    const bar = new THREE.PlaneGeometry(1, 0.16).rotateX(-Math.PI / 2);

    // the crowd, so it is clear what the distance refers to
    const crowd = new THREE.Mesh(new THREE.PlaneGeometry(100, 27).rotateX(-Math.PI / 2), mat(0x4d8dff, 0.12));
    crowd.position.set(0, 0.02, CROWD_LINE_Z + 13.5);
    crowd.renderOrder = 9;

    const box = document.createElement('div');
    box.id = 'builder-safety';
    box.setAttribute('role', 'status');
    if (panel) panel.append(box);
    let shownText = '';

    function showList(report) {
        const text = JSON.stringify(report);
        if (text === shownText) return; // dragging: do not rebuild the list on every move
        shownText = text;
        box.className = report.ok ? 'ok' : 'bad';
        box.replaceChildren();
        const title = document.createElement('div');
        title.className = 'safety-title';
        title.textContent = `${report.ok ? '✅' : '⚠️'} ${report.title}`;
        box.append(title);
        for (const line of report.lines) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = line.text;
            b.title = 'Gerät auswählen';
            b.addEventListener('click', () => onPick(line.id));
            box.append(b);
        }
        box.title = 'Planungshilfe für die 3D-Show. Für echte Pyrotechnik gelten die Vorgaben von Pyrotechniker und Gerät.';
    }

    return {
        /** fixtures of the editor; the one under the mouse (not placed yet) may be in the list too */
        update(fixtures) {
            const results = checkPyroSafety(fixtures);
            root.clear();
            if (results.length) root.add(crowd);
            for (const r of results) {
                const c = r.ok ? OK : BAD;
                for (const [geo, opacity, order] of [[disc, 0.16, 10], [edge, 0.95, 11]]) {
                    const m = new THREE.Mesh(geo, mat(c, opacity));
                    m.position.set(r.x, 0.05, r.z);
                    m.scale.set(r.radius, 1, r.radius);
                    m.renderOrder = order;
                    root.add(m);
                }
                for (const p of r.problems) {
                    const len = Math.hypot(p.x - r.x, p.z - r.z);
                    if (len < 0.1) continue;
                    const m = new THREE.Mesh(bar, mat(BAD, 0.95));
                    m.position.set((p.x + r.x) / 2, 0.06, (p.z + r.z) / 2);
                    m.rotation.y = -Math.atan2(p.z - r.z, p.x - r.x);
                    m.scale.x = len;
                    m.renderOrder = 12;
                    root.add(m);
                }
            }
            showList(safetyReport(results.filter(r => r.id !== 'ghost')));
        },
    };
}
