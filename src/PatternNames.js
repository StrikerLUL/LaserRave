// German names of the built-in laser patterns for lists and previews.
// The keys are what shows and cues store and never change.

export const PATTERN_LABELS = {
    'fan': 'Fächer', 'wave': 'Welle', 'xcross': 'X-Kreuz', 'salvo': 'Salve (Bündel)', 'tunnel': 'Tunnel',
    'sidesweep': 'Seitlicher Schwenk', 'vortex': 'Wirbel', 'strobe': 'Stroboskop', 'scatter': 'Streuung (wild)',
    'liquid': 'Flüssig', 'dna': 'DNA-Spirale', 'cybertron-scan': 'Scanner', 'supernova': 'Supernova',
    'quasar-spin': 'Quasar-Drehung', 'radioactive': 'Radioaktiv', 'ocean-wave': 'Meereswelle',
    'aurora-flow': 'Polarlicht', 'toxic-spill': 'Giftnebel', 'sine': 'Sinuswelle', 'chase': 'Lauflicht',
    'chase-fast': 'Lauflicht schnell', 'zigzag': 'Zickzack', 'sparkle': 'Glitzern', 'pulse': 'Pulsieren',
    'starburst': 'Sternenregen', 'flame': 'Flammen', 'eclipse': 'Finsternis', 'glacier': 'Gletscher',
    'hexagon': 'Sechseck', 'blood-sweep': 'Weiter Schwenk', 'starlight': 'Sternenlicht', 'phantom': 'Phantom',
    'cone': 'Kegel', 'tube': 'Röhre', 'grid': 'Gitter', 'wave-carpet': 'Wellen-Teppich',
    'kick-snap': 'Sprung auf dem Beat', 'bounce': 'Hüpfen', 'mirror-sweep': 'Spiegel-Schwenk', 'pingpong': 'Pingpong',
    'spiral-out': 'Spirale öffnet', 'cascade': 'Kaskade', 'crown': 'Krone', 'ladder': 'Leiter', 'figure8': 'Acht',
    'shutter': 'Wechselblinken', 'rain': 'Regen', 'scissors': 'Schere', 'wave-gate': 'Lichtwelle',
    'heartbeat': 'Herzschlag', 'helix': 'Helix', 'random-hits': 'Zufallstreffer',
};

/** Name to show for a pattern key; unknown keys (own patterns) stay as they are. */
export function patternLabel(key) {
    return PATTERN_LABELS[key] || String(key ?? '');
}
