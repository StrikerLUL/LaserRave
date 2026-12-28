// ── Built-in song list for the suggestions ───────────────────────────────────
// Works offline and without any account. Tempo = BPM of the well-known version
// (rounded; remixes and re-releases can differ). Once a song is loaded, the
// app's own analysis counts, not this number.
// genre: keys of src/ShowGenres.js. mood: keys of MOODS in src/MusicSuggest.js.
// Used by src/MusicSuggest.js.

const T = 'techno', H = 'house', S = 'hardstyle', D = 'dnb', P = 'pop';
const EU = 'euphorisch', DK = 'duester', HA = 'hart', EN = 'entspannt';

// artist, title, genre, bpm, mood
const ROWS = [
    // Techno & Trance
    ['Zombie Nation', 'Kernkraft 400', T, 140, HA],
    ['Darude', 'Sandstorm', T, 136, HA],
    ['Charlotte de Witte', 'Sgadi Li Mi', T, 135, DK],
    ['Boris Brejcha', 'Gravity', T, 125, DK],
    ['Paul Kalkbrenner', 'Sky and Sand', T, 127, EN],
    ['Faithless', 'Insomnia', T, 127, DK],
    ['Underworld', 'Born Slippy', T, 140, DK],
    ['Robert Miles', 'Children', T, 137, EN],
    ['Tiësto', 'Adagio for Strings', T, 140, EU],
    ['Da Hool', 'Meet Her at the Love Parade', T, 133, HA],
    ['Bicep', 'Glue', T, 130, EN],
    ['Fred again..', 'Delilah (pull me out of this)', T, 134, DK],
    ['The Prodigy', 'Firestarter', T, 141, HA],
    ['The Prodigy', 'Omen', T, 140, HA],
    ['Scooter', 'How Much Is the Fish?', T, 140, EU],
    ['Alice Deejay', 'Better Off Alone', T, 137, EU],
    ['ATB', '9 PM (Till I Come)', T, 130, EN],
    // House & Festival
    ['Eric Prydz', 'Opus', H, 126, EU],
    ['Avicii', 'Levels', H, 126, EU],
    ['Avicii', 'The Nights', H, 126, EU],
    ['Avicii', 'Waiting for Love', H, 128, EU],
    ['Avicii', 'Without You', H, 134, EU],
    ['Avicii', 'Wake Me Up', H, 124, EU],
    ['Swedish House Mafia', 'One (Your Name)', H, 125, HA],
    ['Swedish House Mafia', 'Save the World', H, 127, EU],
    ['Swedish House Mafia', "Don't You Worry Child", H, 129, EU],
    ['Martin Garrix', 'Animals', H, 128, HA],
    ['Martin Garrix', 'High on Life', H, 128, EU],
    ['Martin Garrix', 'In the Name of Love', H, 134, EU],
    ['Alesso', 'Heroes (we could be)', H, 126, EU],
    ['Hardwell', 'Spaceman', H, 128, HA],
    ['deadmau5', "Ghosts 'n' Stuff", H, 128, DK],
    ['deadmau5', 'Strobe', H, 128, EN],
    ['David Guetta', 'Titanium', H, 126, EU],
    ['David Guetta', 'Memories', H, 130, EU],
    ['Axwell Λ Ingrosso', 'More Than You Know', H, 123, EU],
    ['Fisher', 'Losing It', H, 125, HA],
    ['James Hype', 'Ferrari', H, 125, HA],
    ['John Summit', 'Where You Are', H, 126, EU],
    ['Stardust', 'Music Sounds Better With You', H, 124, EU],
    ['Daft Punk', 'One More Time', H, 123, EU],
    ['Tiësto', 'The Business', H, 120, DK],
    ['Robin Schulz', 'Prayer in C', H, 123, EN],
    // Hardstyle
    ['Headhunterz', 'Dragonborn', S, 150, HA],
    ['Wildstylez', 'Year of Summer', S, 150, EU],
    ['Brennan Heart', 'Imaginary', S, 150, EU],
    ['Showtek', 'FTS', S, 146, HA],
    ['Da Tweekaz', 'Jägermeister', S, 150, HA],
    ['Sub Zero Project', 'The Project', S, 150, HA],
    ['Ran-D', 'Zombie', S, 155, DK],
    // Drum & Bass
    ['Pendulum', 'Tarantula', D, 174, HA],
    ['Pendulum', 'Propane Nightmares', D, 174, DK],
    ['Sub Focus', 'Tidal Wave', D, 174, EU],
    ['Sub Focus', 'Desire', D, 174, EU],
    ['Wilkinson', 'Afterglow', D, 174, EU],
    ['DJ Fresh', 'Gold Dust', D, 177, EU],
    ['Chase & Status', 'Baddadan', D, 175, HA],
    ['Netsky', 'Rio', D, 173, EN],
    ['Rudimental', 'Feel the Love', D, 180, EU],
    ['Kenya Grace', 'Strangers', D, 170, EN],
    // Pop & Rock
    ['Rammstein', 'Du hast', P, 125, HA],
    ['Rammstein', 'Sonne', P, 75, DK],
    ['Linkin Park', 'Numb', P, 110, DK],
    ['Billie Eilish', 'bad guy', P, 135, DK],
    ['The Weeknd', 'Blinding Lights', P, 171, EU],
    ['Dua Lipa', "Don't Start Now", P, 124, EU],
    ['Peter Fox', 'Haus am See', P, 124, EN],
    ['Major Lazer', 'Lean On', P, 98, EN],
    ['Kygo', 'Firestone', P, 112, EN],
];

export const CATALOG = ROWS.map(([artist, title, genre, bpm, mood]) => ({ artist, title, genre, bpm, mood }));
