// ═══════════════════════════════════════════════════════════════════════
//  Genres for the show generator — each genre changes which laser patterns
//  are used, how often the look changes, the colours, the strobe before a
//  drop and the effects (pyro, CO₂, fireworks, LED-wall pictures).
//  "auto" guesses the genre from the tempo (BPM).
//  Used by src/ShowGenerator.js and src/AutoShow.js.
// ═══════════════════════════════════════════════════════════════════════

export const GENRE_LABELS = {
    auto: 'Genre: automatisch',
    techno: 'Techno',
    house: 'House',
    hardstyle: 'Hardstyle',
    dnb: 'Drum & Bass',
    pop: 'Pop',
};

/**
 * pools / changeBars override the generator's defaults per part type (only
 * looks a real rig can do: no random-hits / starburst / sparkle / heartbeat,
 * see POOLS in src/ShowGenerator.js).
 * cool / warm: colour names (src/Cues.js CUE_COLORS) for calm / loud parts.
 * strobeBeats: strobe length before a drop for [normal, wild] (ruhig: none).
 * led: LED-wall picture per part type (src/LedVisuals.js).
 * pyro: how often flames shoot inside a drop, 0 (every 4 bars) … 2 (every 2 bars and more), see PYRO_BARS in
 * src/AutoShow.js; co2Every: bars between extra CO₂ hits in a drop (0 = only at its start).
 */
export const GENRES = {
    techno: {
        pools: {
            strophe: ['chase', 'sidesweep', 'mirror-sweep', 'pingpong', 'cascade', 'zigzag', 'cybertron-scan', 'grid'],
            drop: ['kick-snap', 'scissors', 'grid', 'xcross', 'salvo', 'shutter', 'crown', 'tube'],
        },
        changeBars: { strophe: 16, drop: 16 },
        cool: ['blau', 'cyan', 'lila'], warm: ['rot', 'lila', 'blau', 'cyan'],
        strobeBeats: [3, 7],
        led: { intro: 'wellen', strophe: 'kacheln', break: 'plasma', buildup: 'tunnel', drop: 'kacheln', outro: 'wellen' },
        pyro: 1, co2Every: 16,
    },
    house: {
        pools: {
            strophe: ['wave', 'fan', 'helix', 'figure8', 'cone', 'dna', 'ocean-wave'],
            drop: ['crown', 'mirror-sweep', 'cone', 'fan', 'quasar-spin', 'supernova', 'bounce'],
        },
        cool: ['lila', 'blau', 'pink'], warm: ['pink', 'orange', 'gelb', 'lila'],
        strobeBeats: [3, 3],
        led: { intro: 'plasma', strophe: 'wellen', break: 'plasma', buildup: 'tunnel', drop: 'strahlen', outro: 'plasma' },
        pyro: 0, co2Every: 0,
    },
    hardstyle: {
        pools: {
            buildup: ['ladder', 'spiral-out', 'chase-fast', 'vortex', 'shutter'],
            drop: ['supernova', 'xcross', 'salvo', 'kick-snap', 'blood-sweep', 'flame', 'scissors', 'crown'],
        },
        changeBars: { drop: 4 },
        cool: ['cyan', 'blau', 'lila'], warm: ['rot', 'orange', 'gelb'],
        strobeBeats: [7, 15],
        led: { intro: 'plasma', strophe: 'wellen', break: 'wellen', buildup: 'tunnel', drop: 'strahlen', outro: 'plasma' },
        pyro: 2, co2Every: 8,
    },
    dnb: {
        pools: {
            strophe: ['chase-fast', 'zigzag', 'sidesweep', 'cascade', 'pingpong'],
            drop: ['bounce', 'kick-snap', 'scissors', 'salvo', 'radioactive', 'toxic-spill', 'xcross'],
        },
        changeBars: { strophe: 8, drop: 8 },
        cool: ['grün', 'cyan', 'blau'], warm: ['grün', 'gelb', 'rot', 'cyan'],
        strobeBeats: [3, 7],
        led: { intro: 'wellen', strophe: 'kacheln', break: 'wellen', buildup: 'tunnel', drop: 'kacheln', outro: 'wellen' },
        pyro: 1, co2Every: 8,
    },
    pop: {
        pools: {
            intro: ['ocean-wave', 'aurora-flow', 'sine', 'glacier'],
            strophe: ['wave', 'fan', 'sine', 'wave-carpet', 'ocean-wave', 'figure8', 'liquid'],
            drop: ['fan', 'crown', 'mirror-sweep', 'helix', 'tube', 'quasar-spin', 'supernova'],
        },
        changeBars: { strophe: 8, drop: 8 },
        cool: ['blau', 'lila', 'cyan', 'pink'], warm: ['pink', 'gelb', 'orange', 'lila', 'cyan'],
        strobeBeats: [0, 3],
        led: { intro: 'plasma', strophe: 'wellen', break: 'plasma', buildup: 'tunnel', drop: 'strahlen', outro: 'plasma' },
        pyro: 0, co2Every: 0,
    },
};

/** Guess from the tempo (the half-time DnB case is already doubled by the analysis). */
export function guessGenre(bpm) {
    const b = +bpm || 120;
    if (b >= 160) return 'dnb';
    if (b >= 145) return 'hardstyle';
    if (b >= 126) return 'techno';
    if (b >= 115) return 'house';
    return 'pop';
}

/** The genre key to use ("auto" or unknown → guessed from the BPM). */
export function resolveGenre(genre, bpm) {
    return GENRES[genre] ? genre : guessGenre(bpm);
}

export function genreSpec(genre, bpm) {
    return GENRES[resolveGenre(genre, bpm)];
}
