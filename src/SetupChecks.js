// ── Setup checklist: what still has to be started, installed or allowed ──────
// evaluateChecks() is pure: it gets a snapshot of the environment and returns
// the list the checklist panel shows. The panel (src/features/setupChecklist.js)
// gathers the snapshot (browser features, bridge probe, MIDI, remotes …).

/**
 * status:
 *   ok          – done / running
 *   todo        – needed for something you switched on (or for the app itself)
 *   optional    – only needed for an extra; shows how to set it up
 *   unsupported – this browser cannot do it; use another one
 */
export const STATUS_ICON = { ok: '✅', todo: '⚠️', optional: '➖', unsupported: '⛔' };
export const STATUS_ORDER = { todo: 0, unsupported: 1, optional: 2, ok: 3 };

export function evaluateChecks(env = {}) {
    const out = [];
    const add = (id, title, status, detail, how = '', cmd = '') => out.push({ id, title, status, detail, how, cmd });
    const bridge = env.bridge || { state: 'unknown' };
    const midi = env.midi || {};
    const bridgeNeeded = !!(env.dmxEnabled || env.linkEnabled);

    add('webgl', 'Grafik (WebGL 2)', env.webgl2 === false ? 'unsupported' : 'ok',
        env.webgl2 === false ? 'Dieser Browser kann die 3D-Bühne nicht darstellen.' : 'Die 3D-Bühne läuft.',
        env.webgl2 === false ? 'Aktuellen Chrome, Edge oder Firefox verwenden und Hardware-Beschleunigung einschalten.' : '');

    add('song', 'Song geladen', env.songLoaded ? 'ok' : 'todo',
        env.songLoaded ? 'Ein Song ist geladen und analysiert.' : 'Noch kein Song geladen.',
        env.songLoaded ? '' : 'Oben „🎵 Song laden“ und eine oder mehrere Audiodateien auswählen (oder 🎤 Live-Eingang).');

    if (env.outputLatency > 0.1) {
        add('latency', 'Audio-Verzögerung', 'optional',
            `Die Ausgabe hängt ${Math.round(env.outputLatency * 1000)} ms hinterher (typisch für Bluetooth).`,
            'LaserRave gleicht das aus. Wirken die Laser trotzdem zu früh oder zu spät: „Sync-Offset“ im Live-Tab anpassen oder Kabel-Kopfhörer nutzen.');
    }

    // Bridge (DMX / Art-Net and Ableton Link)
    if (bridge.state === 'ok') {
        add('bridge', 'Art-Net-Brücke', 'ok', `Läuft (${env.bridgeUrl || 'ws://localhost:7475'}).`);
    } else {
        add('bridge', 'Art-Net-Brücke', bridgeNeeded ? 'todo' : 'optional',
            bridge.state === 'unknown' ? 'Noch nicht geprüft.' : `Nicht erreichbar unter ${env.bridgeUrl || 'ws://localhost:7475'}.`
                + (bridgeNeeded ? ` Gebraucht für ${[env.dmxEnabled && 'DMX', env.linkEnabled && 'Ableton Link'].filter(Boolean).join(' und ')}.` : ' Nur für echte Laser/Lampen (DMX) oder Ableton Link nötig.'),
            'Im Projektordner ein Terminal öffnen und die Brücke starten (Node.js 18 oder neuer). Fenster offen lassen.',
            env.linkEnabled ? 'npm run bridge -- --link' : 'npm run bridge');
    }

    if (env.dmxEnabled) {
        add('dmx', 'DMX-Ausgabe', bridge.state === 'ok' ? 'ok' : 'todo',
            bridge.state === 'ok' ? 'Eingeschaltet, die Brücke sendet Art-Net.' : 'Eingeschaltet, aber die Brücke läuft nicht.',
            bridge.state === 'ok' ? '' : 'Brücke starten (siehe oben). Für ein bestimmtes Interface: npm run bridge -- --host 192.168.1.50 · für sACN statt Art-Net: npm run bridge -- --sacn');
    } else {
        add('dmx', 'DMX-Ausgabe', 'optional', 'Aus. Nur für echte Laser und Lampen.',
            'Live-Tab → „DMX / Art-Net“ → „DMX-Ausgabe an“, Profil und Startadresse wählen.');
    }

    if (env.dmxEnabled) {
        add('safety', 'Publikums-Schutz', env.safetyEnabled === false ? 'todo' : 'ok',
            env.safetyEnabled === false ? 'Aus: echte Laser können ins Publikum strahlen.' : 'An: Strahlen unter der sicheren Höhe bleiben für DMX dunkel.',
            env.safetyEnabled === false ? 'Live-Tab → „DMX / Art-Net“ → „🛡️ Publikums-Schutz an“ und die sichere Höhe einstellen. Not-Aus: Taste X.' : '');
    }

    if (env.linkEnabled) {
        let st = 'todo', detail = 'Eingeschaltet, aber die Brücke läuft nicht.', how = 'Brücke mit Link starten.', cmd = 'npm run bridge -- --link';
        if (bridge.state === 'ok') {
            if (bridge.linkData) { st = 'ok'; detail = 'Tempo und Beat kommen an.'; how = ''; cmd = ''; }
            else if (bridge.link === false) { detail = 'Die Brücke läuft ohne --link.'; how = 'Brücke beenden (Strg+C) und neu starten mit:'; }
            else if (bridge.linkModule === false) {
                detail = 'Das Link-Modul ist nicht installiert.';
                how = 'Einmalig im Projektordner installieren (braucht C++-Build-Tools), dann die Brücke neu starten.';
                cmd = 'npm install abletonlink';
            } else { st = 'ok'; detail = 'Brücke mit Link läuft, wartet auf eine Link-Session (z. B. Ableton, Traktor).'; how = ''; cmd = ''; }
        }
        add('link', 'Ableton Link', st, detail, how, cmd);
    }

    // MIDI
    if (midi.supported === false) {
        add('midi', 'MIDI', env.midiNeeded ? 'unsupported' : 'optional',
            'Dieser Browser hat kein Web MIDI.', 'Chrome oder Edge verwenden (Firefox nur mit Add-on, Safari gar nicht).');
    } else if (midi.permission === 'granted') {
        const n = (midi.inputs || 0) + (midi.outputs || 0);
        add('midi', 'MIDI', n ? 'ok' : (env.midiNeeded ? 'todo' : 'optional'),
            n ? `${midi.inputs || 0} Eingänge, ${midi.outputs || 0} Ausgänge gefunden.` : 'Erlaubt, aber kein Gerät gefunden.',
            n ? '' : 'Controller per USB anschließen. Für Software (DAW, DJ-Programm) einen virtuellen MIDI-Port anlegen: macOS „IAC-Treiber“, Windows z. B. loopMIDI.');
    } else {
        add('midi', 'MIDI', env.midiNeeded ? 'todo' : 'optional',
            midi.permission === 'denied' ? 'Der Zugriff wurde abgelehnt.' : 'Noch nicht erlaubt.',
            midi.permission === 'denied' ? 'In den Website-Einstellungen des Browsers MIDI für diese Seite erlauben.' : '„🎹 MIDI“ öffnen und den Zugriff erlauben.');
    }

    add('remote', 'Handy-Fernbedienung', env.remotes > 0 ? 'ok' : 'optional',
        env.remotes > 0 ? `${env.remotes} Handy verbunden.` : 'Kein Handy verbunden.',
        env.remotes > 0 ? '' : 'Live-Tab → „Raum öffnen“, dann den Link „📱 Fernbedienung“ auf dem Handy öffnen (gleiches WLAN nicht nötig).');

    const sp = env.spotify || {};
    if (sp.connected) {
        add('spotify', 'Spotify', 'ok', 'Verbunden: Playlists, Lieblingssongs und Suche unter „🎧 Musik finden“.');
    } else if (sp.clientId) {
        add('spotify', 'Spotify', sp.expired ? 'todo' : 'optional',
            sp.expired ? 'Die Anmeldung ist abgelaufen (Spotify beendet sie nach 6 Monaten).' : 'Client-ID eingetragen, aber nicht verbunden.',
            '„🎧 Musik finden“ → „Spotify“ → „Mit Spotify verbinden“.');
    } else {
        add('spotify', 'Spotify', 'optional', 'Nicht eingerichtet. Nur nötig, um Spotify-Playlists und die Suche zu nutzen; Musikvorschläge gehen auch ohne.',
            'Auf developer.spotify.com/dashboard eine App anlegen („Create app“, Web API ankreuzen; das Konto braucht Premium), diese Adresse als „Redirect URI“ eintragen und die Client-ID unter „🎧 Musik finden“ → „Spotify“ einfügen:',
            sp.redirectUri || '');
    }

    add('export', '4K-Video-Export', env.webcodecs ? 'ok' : 'unsupported',
        env.webcodecs ? 'Der Browser kann Videos selbst kodieren.' : 'Dieser Browser kann keine Videos kodieren (WebCodecs fehlt).',
        env.webcodecs ? '' : 'Für den Export Chrome oder Edge verwenden.');

    add('storage', 'Shows speichern', env.indexedDB === false ? 'unsupported' : (env.persisted ? 'ok' : 'optional'),
        env.indexedDB === false ? 'Speichern im Browser ist nicht möglich (privates Fenster?).'
            : env.persisted ? 'Cues, Setlists und Analysen bleiben dauerhaft gespeichert.' : 'Gespeichert wird, aber der Browser darf bei Platzmangel aufräumen.',
        env.indexedDB === false ? 'Normales Fenster statt privatem Modus verwenden.' : env.persisted ? '' : '„Dauerhaft speichern“ anklicken, und zur Sicherheit ab und zu „Projekt exportieren“.');

    return out.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
}

/** Number of open items (todo) for the badge. */
export function openCount(checks) { return checks.filter(c => c.status === 'todo').length; }
