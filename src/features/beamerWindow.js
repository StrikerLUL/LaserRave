// ── Feature: Beamer-Fenster ──────────────────────────────────────────────────
// A second window that shows only the show (no buttons), for a projector or a
// second screen. It mirrors the 3D view as a live video stream of the canvas;
// you keep controlling everything in the main window. Double-click = fullscreen.

import { gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'beamer-window';

const PAGE = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>LaserRave – Beamer</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden;cursor:none}
video{width:100%;height:100%;object-fit:contain;background:#000}
#hint{position:fixed;left:50%;top:16px;transform:translateX(-50%);font:13px system-ui;color:#aaa;background:rgba(0,0,0,.6);padding:6px 12px;border-radius:4px;transition:opacity 1s}</style>
</head><body><video id="v" autoplay muted playsinline></video><div id="hint">Doppelklick = Vollbild</div>
<script>
document.addEventListener('dblclick',()=>{document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen().catch(()=>{});});
setTimeout(()=>{const h=document.getElementById('hint');if(h)h.style.opacity=0;},3000);
</script></body></html>`;

export function init(host) {
    const grid = gridOf('btn-record');
    if (!grid) return {};
    // plain switch, not saved: the window is never open after a reload
    const row = document.createElement('label');
    row.className = 'toggle';
    row.title = 'Öffnet ein zweites Fenster nur mit der Show. Zieh es auf den Beamer oder zweiten Bildschirm, Doppelklick macht es groß.';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'param-beamer';
    row.append(box, document.createTextNode(' Beamer-Fenster (nur die Show, ohne Knöpfe)'));
    box.addEventListener('change', () => (box.checked ? open() : close()));
    const status = document.createElement('small');
    status.className = 'hint';
    status.id = 'beamer-status';
    toggleList([row, status], { grid });

    let win = null, stream = null;
    function setStatus(t) { status.textContent = t; }
    function open() {
        const canvas = host.canvas();
        if (!canvas || !canvas.captureStream) { setStatus('Dein Browser kann das Bild nicht weitergeben.'); box.checked = false; return; }
        win = window.open('', 'laserrave-beamer', 'popup,width=1280,height=720');
        if (!win) { setStatus('Das Fenster wurde blockiert. Erlaube Pop-ups für diese Seite.'); box.checked = false; return; }
        win.document.open(); win.document.write(PAGE); win.document.close();
        stream = canvas.captureStream(60);
        const v = win.document.getElementById('v');
        v.srcObject = stream;
        v.play && v.play().catch(() => {});
        setStatus('Beamer-Fenster offen. Auf den zweiten Bildschirm ziehen, Doppelklick = Vollbild.');
        win.addEventListener('beforeunload', () => { stopStream(); box.checked = false; setStatus(''); });
    }
    function stopStream() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; }
    function close() { stopStream(); if (win && !win.closed) win.close(); win = null; setStatus(''); }
    window.addEventListener('beforeunload', close);
    return {
        frame() { if (win && win.closed) { stopStream(); win = null; box.checked = false; setStatus(''); } },
    };
}
