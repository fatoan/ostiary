type CacheState<T> = {
  loadedAt: number;
  /** Whether a load ever succeeded (until then, a failed load serves `fallback`). */
  loaded: boolean;
  /** Bumped by invalidate(): a load started before it does not count as fresh. */
  generation: number;
  inFlight: { promise: Promise<T>; generation: number } | null;
  current: T;
};

/**
 * A value each instance reloads at most once per `refreshMs`, so a change made in the admin
 * console reaches every instance within that time. Concurrent requests share one load. The
 * state lives on globalThis under `globalKey`: bundlers and loaders may instantiate a module
 * more than once (Next.js server layers, tsx), and an admin change must reset the cache the
 * auth instance reads.
 *
 * A load invalidated in flight can still finish for its original callers. Only the current
 * generation can publish its result to the cache.
 */
export function refreshingCache<T>(options: {
  globalKey: string;
  refreshMs: number;
  initial: T;
  load: () => Promise<T>;
  /** Serve the last good value (or fallback) after this long. The shared load continues. */
  maxWaitMs?: number;
  /** Served on failure or timeout before any load has succeeded. Default: `initial`. */
  fallback?: () => T;
  /** Logged with the error when a load fails. */
  loadError: string;
}) {
  const globals = globalThis as unknown as Record<string, CacheState<T> | undefined>;
  const state = (globals[options.globalKey] ??= {
    loadedAt: 0,
    loaded: false,
    generation: 0,
    inFlight: null,
    current: options.initial,
  });
  // State left on globalThis by an older version of this module (development reloads).
  state.generation ??= 0;
  state.loaded ??= state.loadedAt > 0;

  function fallbackValue(): T {
    return state.loaded || !options.fallback ? state.current : options.fallback();
  }

  function limitWait(load: Promise<T>, maxWaitMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
    return Promise.race([load, deadline.then(fallbackValue)]).finally(() => clearTimeout(timer));
  }

  function startLoad(): Promise<T> {
    const generation = state.generation;
    const load = options
      .load()
      .then((value) => {
        if (state.generation === generation) {
          state.current = value;
          state.loaded = true;
          state.loadedAt = Date.now();
        }
        return value;
      })
      .catch((error) => {
        console.error(options.loadError, error);
        return fallbackValue();
      })
      .finally(() => {
        if (state.inFlight?.generation === generation) state.inFlight = null;
      });
    const promise = options.maxWaitMs === undefined ? load : limitWait(load, options.maxWaitMs);
    state.inFlight = { promise, generation };
    return promise;
  }

  return {
    /** The cached value, reloaded first when it is older than `refreshMs` or was invalidated. */
    async get(): Promise<T> {
      if (state.loaded && Date.now() - state.loadedAt < options.refreshMs) return state.current;
      // Share a load in progress, unless it started before the last invalidate().
      if (state.inFlight && state.inFlight.generation === state.generation) return state.inFlight.promise;
      return startLoad();
    },
    /** Makes the next `get()` reload (after an admin change), even if a load is in progress. */
    invalidate() {
      state.generation++;
      state.loadedAt = 0;
    },
  };
}
