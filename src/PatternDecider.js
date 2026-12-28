// Live pattern decision: picks the laser pattern every frame from the live
// audio (bass / energy / build-up / kick / melody / vocals), with priority
// rules, hysteresis and a minimum hold time, and lands changes on a downbeat
// when there is a beat grid. Moved out of main.js; pure, so it can be tested.

/** Drop / climax looks. The first two stay scatter/strobe (old behaviour for drop 1 and 2). */
export const DROP_POOL = ['scatter', 'strobe', 'random-hits', 'kick-snap', 'shutter', 'cascade', 'crown'];

/** Drop looks without random jumps, for "Wie echte Laser" (same idea as ShowGenerator.POOLS). */
export const REAL_DROP_POOL = ['kick-snap', 'xcross', 'crown', 'supernova', 'scissors', 'mirror-sweep', 'quasar-spin', 'grid', 'cone'];
/** Looks a real rig cannot play: random jumps per beam, flicker, double bounce. */
export const UNREAL = new Set(['scatter', 'random-hits', 'starburst', 'sparkle', 'rain', 'heartbeat']);

/** Looks that are reserved for drops. */
const DROP_ONLY = new Set(['strobe', 'scatter', 'random-hits']);

export function createPatternDeciderState() {
    return {
        currentPattern:   'fan',   // pattern currently being rendered
        candidatePattern: null,    // pattern that WANTS to take over
        candidateTime:    0,       // how long (s) the candidate has been wanted
        holdTimer:        0,       // seconds remaining before we're allowed to switch

        // Thresholds — tuned for house/techno/EDM but work across genres.
        // In seconds (they used to count frames, so 144 Hz screens switched
        // patterns more than twice as often).
        HYSTERESIS_SEC: 0.1,       // must want the new pattern this long before switching
        MIN_HOLD_SEC:   0.9,       // after switching, lock in for at least this long

        // Variety: every few bars (or at a new phrase) the next pattern of the
        // same mood pool is used, so a long part of a song does not stay on one look.
        variant:        0,         // index into the mood pools
        downbeats:      0,         // downbeats since the last variant change
        varTime:        0,         // seconds since the last variant change (no beat grid)
        BARS_PER_VARIANT_CALM: 8,  // calm parts: new look every 8 bars
        BARS_PER_VARIANT_HOT:  4,  // energetic parts: every 4 bars
        SEC_PER_VARIANT: 9,        // without a beat grid

        // The mood (which pool) is chosen from smoothed band levels. Raw frame
        // values flicker between "bass" and "treble" many times a second; the
        // wanted look then changed every frame, no candidate ever won, and the
        // last drop look (strobe / random hits) stayed on in the next verse.
        sm:             null,      // { bass, mid, high, energy, melody, vocal, kick } smoothed
        SMOOTH_SEC:     0.35,
        unwantedTime:   0,         // seconds the current look has not been wanted
        MAX_UNWANTED_SEC: 2.5,     // then the latest wanted look wins at the next downbeat
    };
}

/**
 * @param {object} st   state from createPatternDeciderState() (mutated)
 * @param {object} inp  { bass, mid, high, energy, kick, buildUp, melody, drums, section,
 *                        isPeakDrop, isSilent, hasGrid, gridCross, dt, vocal,
 *                        forced (cue/remote pattern or null), playing, theme }
 * @returns {string} the pattern to render
 */
export function decidePattern(st, inp) {
  const {
    buildUp, section, isPeakDrop, isSilent,
    hasGrid = false, gridCross = null, dt = 1 / 60,
    forced: forcedPatternNow = null, playing = false, theme = 'dynamic',
  } = inp;
  // Smoothed mood inputs (reset in silence so a new part starts fresh)
  const raw = { bass: inp.bass, mid: inp.mid, high: inp.high, energy: inp.energy,
                melody: inp.melody, vocal: inp.vocal || 0, kick: inp.kick };
  if (!playing || isSilent) st.sm = null;
  else if (!st.sm) st.sm = { ...raw };
  else {
    const a = 1 - Math.exp(-dt / st.SMOOTH_SEC);
    for (const k in raw) st.sm[k] += ((Number.isFinite(raw[k]) ? raw[k] : 0) - st.sm[k]) * a;
  }
  const { bass, mid, high, energy, melody, vocal, kick } = st.sm || raw;
  // ── 1. Determine what pattern is WANTED right now ───────────────────
  let wanted;

  // Remote strobe / programmed cue patterns win over everything
  if (forcedPatternNow && playing) {
    if (st.currentPattern !== forcedPatternNow) {
      st.currentPattern = forcedPatternNow;
      st.candidatePattern = null;
      st.candidateTime = 0;
      st.holdTimer = 0;
    }
    return st.currentPattern;
  }

  // ── Variety clock: advance the pool index on phrases / every few bars ──
  if (Number.isFinite(inp.variety)) {
    // "Abwechslung" slider: 0 → every 16/8 bars, 0.5 → 8/4, 1 → 4/2
    const v = Math.min(1, Math.max(0, inp.variety));
    st.BARS_PER_VARIANT_CALM = Math.max(2, Math.round(16 / Math.pow(2, v * 2)));
    st.BARS_PER_VARIANT_HOT = Math.max(2, Math.round(st.BARS_PER_VARIANT_CALM / 2));
    st.SEC_PER_VARIANT = 4 + (1 - v) * 10;
  }
  if (playing && !isSilent) {
    const bars = energy > 0.6 || isPeakDrop ? st.BARS_PER_VARIANT_HOT : st.BARS_PER_VARIANT_CALM;
    if (hasGrid && gridCross) {
      if (gridCross.downbeat) st.downbeats++;
      if ((gridCross.phraseStart && st.downbeats >= 2) || st.downbeats >= bars) {
        st.variant++; st.downbeats = 0; st.varTime = 0;
      }
    } else {
      st.varTime += dt;
      const sec = st.SEC_PER_VARIANT * (energy > 0.6 ? 0.6 : 1);
      if (st.varTime >= sec) { st.variant++; st.varTime = 0; }
    }
  }
  const realistic = !!inp.realistic; // "Wie echte Laser": only looks a real rig can play
  const pick = (pool, salt = 0) => {
    const real = realistic ? pool.filter(p => !UNREAL.has(p)) : pool;
    const list = real.length ? real : ['wave-gate', 'helix', 'wave'];
    return list[(st.variant + salt) % list.length];
  };
  const dropPool = realistic ? REAL_DROP_POOL : DROP_POOL;

  // Themes with two signature patterns alternate them per song section.
  const secAlt = section && section.id !== undefined ? section.id % 2 : 0;

  if (theme === 'ocean' && playing && !isSilent) {
    // Ocean theme: liquid and ocean-wave take turns per section
    wanted = secAlt === 0 ? 'liquid' : 'ocean-wave';

  } else if (theme === 'synthwave' && playing && !isSilent) {
    // Force the vortex pattern when the synthwave theme is active and music is playing
    wanted = 'vortex';


  } else if (theme === 'aurora' && playing && !isSilent) {
    wanted = 'aurora-flow';

  } else if (theme === 'toxic' && playing && !isSilent) {
    // Toxic theme: toxic-spill and radioactive take turns per section
    wanted = secAlt === 0 ? 'toxic-spill' : 'radioactive';

  } else if (theme === 'neoncity' && playing && !isSilent) {
    wanted = 'dna';

  } else if (theme === 'cybertron' && playing && !isSilent) {
    wanted = 'cybertron-scan';

  } else if (theme === 'cosmic' && playing && !isSilent) {
    // scatter = random jumps per beam, which no real rig can do
    wanted = realistic ? (secAlt === 0 ? 'quasar-spin' : 'tube') : 'scatter';
  } else if (theme === 'eclipse' && playing && !isSilent) {
    wanted = 'eclipse';
  } else if (theme === 'supernova' && playing && !isSilent) {
    wanted = 'supernova';
  } else if (theme === 'phantom' && playing && !isSilent) {
    wanted = 'phantom';
  } else if (theme === 'quasar' && playing && !isSilent) {
    wanted = 'quasar-spin';
  } else if (theme === 'glacier' && playing && !isSilent) {
    wanted = 'glacier';
  } else if (theme === 'hexagon' && playing && !isSilent) {
    wanted = 'hexagon';
  } else if (theme === 'bloodmoon' && playing && !isSilent) {
    wanted = 'blood-sweep';
  } else if (theme === 'starlight' && playing && !isSilent) {
    wanted = 'starlight';

  } else if (theme === 'inferno' && playing && !isSilent) {
    wanted = 'flame';

  } else if (!playing || isSilent) {
    // No music / silence → gentle ambient sweep
    wanted = 'sidesweep';

  } else if (isPeakDrop) {
    // ── DROP / CLIMAX  (energy > 0.85 AND not a build-up) ──────────────
    // Alternate between scatter and strobe so every peak feels different
    // Use the section seed to pick one deterministically per drop section.
    const dropChoice = section ? section.id : 0;
    wanted = pick(dropPool, dropChoice);

  } else if (buildUp > 0.60) {
    // ── INTENSE BUILD-UP  ───────────────────────────────────────────────
    // Salvo converges beams toward a focal point, creating growing tension.
    // If buildUp is extreme (>0.85) switch to tunnel for max claustrophobia.
    wanted = buildUp > 0.85 ? pick(['tunnel', 'shutter', 'spiral-out']) : pick(['salvo', 'spiral-out', 'cascade']);

  } else if (vocal > 0.65 && energy < 0.75) {
    // ── SINGING  ───────────────────────────────────────────────────────
    // Calm, flowing patterns while the voice carries the song
    wanted = energy > 0.45 ? pick(['wave', 'mirror-sweep', 'wave-carpet', 'helix', 'wave-gate']) : pick(['sine', 'figure8', 'mirror-sweep']);

  } else if (energy < 0.12) {
    // ── NEAR-SILENCE / BREAKDOWN  ──────────────────────────────────────
    wanted = 'pulse';

  } else if (energy < 0.25) {
    // ── LOW ENERGY  ────────────────────────────────────────────────────
    // Slow sweeping scan works well for intros and quiet passages
    wanted = mid > bass ? pick(['sine', 'figure8', 'wave-gate']) : pick(['sidesweep', 'mirror-sweep', 'helix']);

  } else {
    // ── NORMAL ENERGY RANGE (0.25–0.85) ─────────────────────────────────
    // Decide based on spectral dominance + section character.
    const bassDom   = bass   > mid  && bass   > high;   // kick-heavy beat
    const trebleDom = high   > bass && high   > mid;    // synth/hi-hat driven
    const midDom    = mid    > bass && mid    > high;   // vocal / melody lead
    const melHigh   = melody > 0.4;                     // strong melody line

    if (bassDom && energy > 0.55) {
      // Hard bass → fan (maximises width, very visible on beat)
      wanted = energy > 0.70 ? pick(['fan', 'kick-snap', 'crown', 'pingpong', 'scissors'])
                             : pick(['zigzag', 'bounce', 'heartbeat', 'ladder', 'crown']);

    } else if (bassDom && kick > 0.50) {
      // Bass + strong kick → salvo bursts (locks then explodes on kick)
      wanted = pick(['salvo', 'cascade', 'kick-snap', 'heartbeat']);

    } else if (trebleDom && energy > 0.50) {
      // High-frequency dominant → fast chase creates urgency
      wanted = energy > 0.68 ? pick(['chase-fast', 'shutter', 'scissors', 'cascade'])
                             : pick(['chase', 'wave-gate', 'helix', 'pingpong']);

    } else if (trebleDom && energy < 0.50) {
      // Quiet treble → starburst (random twinkling fits hi-hats)
      wanted = pick(['starburst', 'rain', 'sparkle']);

    } else if (midDom && melHigh) {
      // Melody lead → wave (smooth travelling ripple follows melodic arc) or vortex
      wanted = energy > 0.65 ? pick(['vortex', 'spiral-out', 'figure8', 'cascade'])
                             : pick(['wave', 'helix', 'mirror-sweep', 'figure8']);

    } else if (midDom) {
      // Mid-dominant without clear melody → tunnel (hypnotic, mid-range)
      wanted = pick(['tunnel', 'figure8', 'cone', 'spiral-out', 'ladder']);

    } else {
      // Mixed / ambiguous → fall back to section baseline (offline analysis)
      // (strobe / scatter only belong to drops: in a normal part they looked wild)
      const base = section && section.pattern;
      wanted = base && !DROP_ONLY.has(base) && !(realistic && UNREAL.has(base)) ? base : pick(['fan', 'wave', 'kick-snap', 'crown', 'helix']);
    }
  }

  // ── 2. Apply hysteresis (avoid jitter) ──────────────────────────────
  // A drop takes over at once. Otherwise, with a beat grid, a new pattern
  // is only committed on a downbeat so changes land on the "1".
  const commit = () => {
    st.currentPattern   = st.candidatePattern;
    st.candidatePattern = null;
    st.candidateTime    = 0;
    st.holdTimer        = st.MIN_HOLD_SEC;
    st.unwantedTime     = 0;
  };
  if (isPeakDrop && wanted !== st.currentPattern && dropPool.includes(wanted)) {
    st.candidatePattern = wanted;
    commit();
    return st.currentPattern;
  }

  if (wanted === st.currentPattern) {
    st.candidatePattern = null;
    st.candidateTime    = 0;
    st.unwantedTime     = 0;
    if (st.holdTimer > 0) st.holdTimer = Math.max(0, st.holdTimer - dt);
    return st.currentPattern;
  }
  st.unwantedTime += dt;

  if (st.holdTimer > 0) {
    st.holdTimer = Math.max(0, st.holdTimer - dt);
    return st.currentPattern; // locked in, don't even consider switching
  }

  const onTheOne = !hasGrid || (gridCross && gridCross.downbeat);
  // A drop look outside the drop, or a look nobody wants any more (even if
  // the wish keeps changing): leave it at the next "1".
  const stale = (DROP_ONLY.has(st.currentPattern) && !isPeakDrop) || st.unwantedTime > st.MAX_UNWANTED_SEC;
  if (wanted === st.candidatePattern) {
    st.candidateTime += dt;
    // never wait longer than ~2 bars for a downbeat
    if (st.candidateTime >= st.HYSTERESIS_SEC && (onTheOne || st.candidateTime > 4)) commit();
    else if (stale && (onTheOne || st.unwantedTime > 4)) commit();
  } else {
    // New candidate — start counting
    st.candidatePattern = wanted;
    st.candidateTime    = 0;
    if (stale && (onTheOne || st.unwantedTime > 4)) commit();
  }

  return st.currentPattern;}
