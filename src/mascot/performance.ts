export interface RenderBudget {
  minPixelRatio?: number;
  maxPixelRatio?: number;
  /** Bound the cost of wide displays independently of their CSS pixel ratio. */
  maxPixels?: number;
}

function positive(value: number | undefined, fallback: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createRenderBudget(options: RenderBudget = {}) {
  const min = Math.max(0.5, positive(options.minPixelRatio, 0.85));
  const max = Math.max(min, positive(options.maxPixelRatio, 1.8));
  const maxPixels = positive(options.maxPixels, 1_350_000);
  let ratio = max,
    ceiling = max,
    floor = min;
  let elapsed = 0,
    frames = 0,
    fastWindows = 0,
    reduced = false;

  function reset() {
    elapsed = 0;
    frames = 0;
    fastWindows = 0;
  }

  function resize(width: number, height: number) {
    const nextCeiling = Math.min(
      max,
      window.devicePixelRatio || 1,
      Math.sqrt(maxPixels / Math.max(1, width * height)),
    );
    if (nextCeiling !== ceiling) {
      // Keep a throttled animation budget, but let an uncapped surface regain its native resolution.
      const atCeiling = ratio === ceiling;
      ceiling = nextCeiling;
      floor = Math.min(min, ceiling);
      ratio = atCeiling ? ceiling : Math.max(floor, Math.min(ratio, ceiling));
      reset();
    }
    return reduced ? ceiling : ratio;
  }

  function setReducedMotion(value: boolean) {
    reduced = value;
    reset();
  }

  function sample(seconds: number) {
    if (reduced || !Number.isFinite(seconds) || seconds <= 0) return false;
    // A slow GPU can take over 250 ms per frame. Cap long stalls without discarding every sample.
    elapsed += Math.min(seconds, 0.25);
    frames++;
    if (elapsed < 1.5 || frames < 12) return false;
    const average = elapsed / frames;
    elapsed = frames = 0;
    const last = ratio;
    if (average > 0.022) {
      ratio = Math.max(floor, ratio - 0.18);
      fastWindows = 0;
    } else if (average < 0.0175) {
      if (++fastWindows >= 4) {
        ratio = Math.min(ceiling, ratio + 0.1);
        fastWindows = 0;
      }
    } else fastWindows = 0;
    return ratio !== last;
  }

  // A static pose can use full resolution without erasing the previous moving-frame budget.
  return {
    resize,
    sample,
    reset,
    setReducedMotion,
    get ratio() {
      return reduced ? ceiling : ratio;
    },
  };
}
