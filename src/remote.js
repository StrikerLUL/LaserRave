// Phone remote: connects to the host's PeerJS room and sends show commands.
import Peer from 'peerjs';

const statusEl = document.getElementById('status');
const joinEl = document.getElementById('join');
const roomInput = document.getElementById('room');
let conn = null;

function setStatus(text, color = '#888') { statusEl.textContent = text; statusEl.style.color = color; }

function connect(roomId) {
    if (!roomId) return;
    setStatus('Verbinde…');
    const peer = new Peer();
    peer.on('open', () => {
        conn = peer.connect(roomId, { reliable: true, metadata: { role: 'remote' } });
        conn.on('open', () => { setStatus(`Verbunden mit ${roomId}`, '#00ffaa'); joinEl.style.display = 'none'; });
        conn.on('close', () => { setStatus('Verbindung getrennt', '#ff5577'); joinEl.style.display = 'block'; });
        conn.on('error', () => setStatus('Fehler bei der Verbindung', '#ff5577'));
    });
    peer.on('error', (e) => { setStatus('Fehler: ' + (e.type || e.message), '#ff5577'); joinEl.style.display = 'block'; });
}

function send(action, value = null) {
    if (conn && conn.open) conn.send({ type: 'remote', action, value });
    if (navigator.vibrate) navigator.vibrate(15);
}

document.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', () => send(btn.dataset.action, btn.dataset.value ?? null));
});
// Hold buttons: on while pressed
document.querySelectorAll('[data-hold]').forEach(btn => {
    const on = (e) => { e.preventDefault(); btn.classList.add('held'); send(btn.dataset.hold, true); };
    const off = () => { if (!btn.classList.contains('held')) return; btn.classList.remove('held'); send(btn.dataset.hold, false); };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointerleave', off);
    btn.addEventListener('pointercancel', off);
});

document.getElementById('btn-connect').addEventListener('click', () => connect(roomInput.value.trim()));
const room = new URLSearchParams(location.search).get('room');
if (room) connect(room);
else { joinEl.style.display = 'block'; setStatus('Raum-ID eingeben'); }
