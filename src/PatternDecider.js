// Live pattern decision: picks the laser pattern every frame from the live
// audio (bass / energy / build-up / kick / melody / vocals), with priority
// rules, hysteresis and a minimum hold time, and lands changes on a downbeat
// when there is a beat grid. Moved out of main.js; pure, so it can be tested.

/** Drop / climax looks. The first two stay scatter/strobe (old behaviour for drop 1 and 2). */
export const DROP_POOL = ['scatter', 'strobe', 'random-hits', 'kick-snap', 'shutter', 'cascade', 'crown'];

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
    bass, mid, high, energy, kick, buildUp, melody, section, isPeakDrop, isSilent,
    hasGrid = false, gridCross = null, dt = 1 / 60, vocal = 0,
    forced: forcedPatternNow = null, playing = false, theme = 'dynamic',
  } = inp;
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
  const pick = (pool, salt = 0) => pool[(st.variant + salt) % pool.length];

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
    wanted = 'scatter';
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
    wanted = pick(DROP_POOL, dropChoice);

  } else if (buildUp > 0.60) {
    // ── INTENSE BUILD-UP  ───────────────────────────────────────────────
    // Salvo converges beams toward a focal point, creating growing tension.
    // If buildUp is extreme (>0.85) switch to tunnel for max claustrophobia.
    wanted = buildUp > 0.85 ? pick(['tunnel', 'shutter', 'spiral-out']) : pick(['salvo', 'spiral-out', 'cascade']);

  } else if (vocal > 0.65 && energy < 0.75) {
    // ── SINGING  ───────────────────────────────────────────────────────
    // Calm, flowing patterns while the voice carries the song
    wanted = energy > 0.45 ? pick(['wave', 'mirror-sweep', 'helix', 'wave-gate']) : pick(['sine', 'figure8', 'mirror-sweep']);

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
      wanted = energy > 0.70 ? pick(['fan', 'kick-snap', 'crown', 'pingpong', 'scissors', 'random-hits'])
                             : pick(['zigzag', 'bounce', 'heartbeat', 'ladder', 'crown']);

    } else if (bassDom && kick > 0.50) {
      // Bass + strong kick → salvo bursts (locks then explodes on kick)
      wanted = pick(['salvo', 'cascade', 'kick-snap', 'heartbeat']);

    } else if (trebleDom && energy > 0.50) {
      // High-frequency dominant → fast chase creates urgency
      wanted = energy > 0.68 ? pick(['chase-fast', 'shutter', 'random-hits', 'scissors'])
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
      wanted = pick(['tunnel', 'figure8', 'spiral-out', 'ladder']);

    } else {
      // Mixed / ambiguous → fall back to section baseline (offline analysis)
      wanted = section ? section.pattern : 'fan';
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
  };
  if (isPeakDrop && wanted !== st.currentPattern && DROP_POOL.includes(wanted)) {
    st.candidatePattern = wanted;
    commit();
    return st.currentPattern;
  }

  if (st.holdTimer > 0) {
    st.holdTimer = Math.max(0, st.holdTimer - dt);
    return st.currentPattern; // locked in, don't even consider switching
  }

  if (wanted === st.currentPattern) {
    st.candidatePattern = null;
    st.candidateTime    = 0;
    return st.currentPattern;
  }

  if (wanted === st.candidatePattern) {
    st.candidateTime += dt;
    const onTheOne = !hasGrid || (gridCross && gridCross.downbeat);
    // never wait longer than ~2 bars for a downbeat
    if (st.candidateTime >= st.HYSTERESIS_SEC && (onTheOne || st.candidateTime > 4)) commit();
  } else {
    // New candidate — start counting
    st.candidatePattern = wanted;
    st.candidateTime    = 0;
  }

  return st.currentPattern;}
