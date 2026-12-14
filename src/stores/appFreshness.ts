import { readable, type Subscriber } from 'svelte/store';
import { buildId } from '@/lib/version';
import { readValidationInput, noteValidatedResponse } from '@/lib/http/validatedResponse';

export type AppFreshnessState = {
  status: 'checking' | 'current' | 'different' | 'unable';
  reason?: string;
};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function compareBuildIdentity(local: string | null, manifest: unknown): AppFreshnessState {
  if (!local || !ID.test(local))
    return { status: 'unable', reason: 'Development or unknown build.' };
  if (!manifest || typeof manifest !== 'object')
    return { status: 'unable', reason: 'Invalid build information.' };
  const info = manifest as Record<string, unknown>;
  if (
    info.schemaVersion !== 1 ||
    typeof info.buildId !== 'string' ||
    !ID.test(info.buildId) ||
    typeof info.version !== 'string' ||
    !info.version ||
    info.version.length > 100 ||
    typeof info.gitHash !== 'string' ||
    !/^(dev|[0-9a-f]{7,40})$/.test(info.gitHash)
  ) {
    return { status: 'unable', reason: 'Invalid build information.' };
  }
  return { status: local === info.buildId ? 'current' : 'different' };
}

/** Focus/visibility are bounded lifecycle signals, not a polling loop. */
export function createAppFreshness(
  localId: string | null = buildId,
  request: typeof fetch = (...args) => fetch(...args)
) {
  let publish: Subscriber<AppFreshnessState> | null = null;
  let inflight: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let generation = 0;
  let lastAttempt = -Infinity;
  let mounted = false;

  function check(): Promise<void> {
    if (!mounted) return Promise.resolve();
    if (inflight) return inflight;
    if (Date.now() - lastAttempt < 60_000) return Promise.resolve();
    lastAttempt = Date.now();
    if (!localId || !ID.test(localId)) {
      publish?.({ status: 'unable', reason: 'Development or unknown build.' });
      return Promise.resolve();
    }
    if (navigator.onLine === false) {
      publish?.({ status: 'unable', reason: 'Offline. Return online to check.' });
      return Promise.resolve();
    }
    const epoch = ++generation;
    const abort = new AbortController();
    controller = abort;
    publish?.({ status: 'checking' });
    const deadline = setTimeout(() => abort.abort(), 5000);
    inflight = (async () => {
      try {
        const aborted = new Promise<never>((_, reject) => {
          abort.signal.addEventListener('abort', () => reject(new Error('Check interrupted.')), {
            once: true,
          });
        });
        const load = async () => {
          const response = await request('/build-info.json', {
            cache: 'no-store',
            credentials: 'omit',
            mode: 'same-origin',
            redirect: 'error',
            headers: { accept: 'application/json' },
            signal: abort.signal,
          });
          if (
            !response.ok ||
            !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
          )
            throw new Error('Build information unavailable.');
          const input = await readValidationInput(response, {
            maxBytes: 2048,
            maxChars: 2048,
          });
          if (typeof input === 'string') return compareBuildIdentity(localId, JSON.parse(input));
          const state = compareBuildIdentity(localId, JSON.parse(input.text));
          if (state.status !== 'unable' && mounted && generation === epoch && !abort.signal.aborted)
            noteValidatedResponse(response, 'build-identity', input.bytes);
          return state;
        };
        const state = await Promise.race([load(), aborted]);
        if (mounted && generation === epoch) publish?.(state);
      } catch {
        if (mounted && generation === epoch)
          publish?.({
            status: 'unable',
            reason: 'Could not reach valid build information. Try again after a minute.',
          });
      } finally {
        clearTimeout(deadline);
        if (generation === epoch) {
          inflight = null;
          controller = null;
        }
      }
    })();
    return inflight;
  }
  const store = readable<AppFreshnessState>(
    { status: 'unable', reason: 'Not checked yet.' },
    (set) => {
      publish = set;
      if (typeof window === 'undefined') return;
      mounted = true;
      const resume = () => {
        if (document.visibilityState !== 'hidden') void check();
      };
      const offline = () => {
        generation++;
        controller?.abort();
        controller = null;
        inflight = null;
        set({ status: 'unable', reason: 'Offline. Return online to check.' });
      };
      window.addEventListener('focus', resume);
      window.addEventListener('online', resume);
      window.addEventListener('offline', offline);
      document.addEventListener('visibilitychange', resume);
      void check();
      return () => {
        mounted = false;
        generation++;
        controller?.abort();
        controller = null;
        inflight = null;
        set({ status: 'unable', reason: 'Not checked since returning to authoring.' });
        publish = null;
        window.removeEventListener('focus', resume);
        window.removeEventListener('online', resume);
        window.removeEventListener('offline', offline);
        document.removeEventListener('visibilitychange', resume);
      };
    }
  );
  return { subscribe: store.subscribe, check };
}
export const appFreshness = createAppFreshness();
