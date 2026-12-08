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
        conn.on('open', () => { setStatus(`Verbunden mit ${roomId}`, '#00ffaa'); joinEl.style.display = 'none'; send('hello'); });
        conn.on('data', data => { if (data && data.type === 'remote-info') renderInfo(data); });
        conn.on('close', () => { setStatus('Verbindung getrennt', '#ff5577'); joinEl.style.display = 'block'; });
        conn.on('error', () => setStatus('Fehler bei der Verbindung', '#ff5577'));
    });
    peer.on('error', (e) => { setStatus('Fehler: ' + (e.type || e.message), '#ff5577'); joinEl.style.display = 'block'; });
}

let lastPatternsKey = '';
function renderInfo(info) {
    const box = document.getElementById('patterns');
    const cueCount = document.getElementById('cue-count');
    if (cueCount) cueCount.textContent = info.cues ? `· ${info.cues} Cues im Song` : '';
    if (!box || !Array.isArray(info.patterns)) return;
    const key = info.patterns.map(p => p.value).join('|');
    if (key !== lastPatternsKey) {
        lastPatternsKey = key;
        box.innerHTML = '';
        for (const p of info.patterns.slice(0, 60)) {
            const b = document.createElement('button');
            b.textContent = String(p.label).slice(0, 24);
            b.dataset.value = String(p.value);
            b.addEventListener('click', () => send('pattern', b.dataset.value));
            box.appendChild(b);
        }
    }
    box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === info.pattern));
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
