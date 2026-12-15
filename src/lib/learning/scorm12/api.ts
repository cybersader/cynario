export interface Scorm12Api {
  LMSInitialize(parameter: string): string;
  LMSFinish(parameter: string): string;
  LMSGetValue(element: string): string;
  LMSSetValue(element: string, value: string): string;
  LMSCommit(parameter: string): string;
  LMSGetLastError(): string;
  LMSGetErrorString(errorCode: string): string;
  LMSGetDiagnostic(errorCode: string): string;
}

export interface ScormWindowLike {
  readonly parent?: ScormWindowLike;
  readonly opener?: ScormWindowLike | null;
  readonly API?: unknown;
}

export interface ApiDiscoveryIssue {
  branch: 'parent' | 'opener';
  message: string;
}

export type ApiDiscoveryResult =
  | { ok: true; api: Scorm12Api; issues: readonly ApiDiscoveryIssue[] }
  | { ok: false; reason: 'not-found' | 'traversal-limit'; issues: readonly ApiDiscoveryIssue[] };

const REQUIRED_FUNCTIONS = [
  'LMSInitialize',
  'LMSFinish',
  'LMSGetValue',
  'LMSSetValue',
  'LMSCommit',
  'LMSGetLastError',
  'LMSGetErrorString',
  'LMSGetDiagnostic',
] as const;

export function isScorm12Api(value: unknown): value is Scorm12Api {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) return false;
  return REQUIRED_FUNCTIONS.every(
    (name) =>
      typeof (value as Record<(typeof REQUIRED_FUNCTIONS)[number], unknown>)[name] === 'function'
  );
}

/**
 * Discover SCORM 1.2's conventional `API` object. Parent ancestry is exhausted
 * first; only then is opener ancestry considered. Traversal is bounded and all
 * property access is guarded because cross-origin Window proxies may throw.
 */
export function discoverScorm12Api(start: ScormWindowLike, maxWindows = 32): ApiDiscoveryResult {
  const issues: ApiDiscoveryIssue[] = [];
  const visited = new Set<ScormWindowLike>();
  let inspected = 0;

  const inspect = (
    candidate: ScormWindowLike,
    branch: ApiDiscoveryIssue['branch']
  ): Scorm12Api | null => {
    if (visited.has(candidate)) return null;
    if (inspected >= maxWindows) return null;
    visited.add(candidate);
    inspected += 1;
    try {
      return isScorm12Api(candidate.API) ? candidate.API : null;
    } catch (error) {
      issues.push({ branch, message: accessMessage(error) });
      return null;
    }
  };

  let current: ScormWindowLike | null | undefined = start;
  let topmostAccessible: ScormWindowLike = start;
  while (current && inspected < maxWindows) {
    const api = inspect(current, 'parent');
    if (api) return { ok: true, api, issues };
    let parent: ScormWindowLike | null | undefined;
    try {
      parent = current.parent;
    } catch (error) {
      issues.push({ branch: 'parent', message: accessMessage(error) });
      break;
    }
    if (!parent || parent === current || visited.has(parent)) break;
    topmostAccessible = parent;
    current = parent;
  }

  let opener: ScormWindowLike | null | undefined;
  try {
    opener = topmostAccessible.opener;
  } catch (error) {
    issues.push({ branch: 'opener', message: accessMessage(error) });
    opener = null;
  }
  if (!opener && topmostAccessible !== start) {
    try {
      opener = start.opener;
    } catch (error) {
      issues.push({ branch: 'opener', message: accessMessage(error) });
      opener = null;
    }
  }

  current = opener;
  while (current && inspected < maxWindows) {
    const api = inspect(current, 'opener');
    if (api) return { ok: true, api, issues };
    let parent: ScormWindowLike | null | undefined;
    try {
      parent = current.parent;
    } catch (error) {
      issues.push({ branch: 'opener', message: accessMessage(error) });
      break;
    }
    if (!parent || parent === current || visited.has(parent)) break;
    current = parent;
  }

  return {
    ok: false,
    reason: inspected >= maxWindows ? 'traversal-limit' : 'not-found',
    issues,
  };
}

function accessMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Window access was denied';
}
