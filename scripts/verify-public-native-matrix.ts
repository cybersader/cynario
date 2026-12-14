import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import publicCandidate from '../src/lib/publicTabletopScenario.json';
import { parseDeck } from '../src/lib/slides/parseDeck';
import {
  PUBLIC_MATRIX_ROUTES,
  PUBLIC_MATRIX_GROUPS,
  PUBLIC_MATRIX_TARGETS,
  PUBLIC_MATRIX_TOPOLOGY,
  PUBLIC_MATRIX_DEFINITION_FINGERPRINT,
  assertPublicMatrixManifest,
  matrixFingerprint,
  publicMatrixCaseTitle,
} from '../src/lib/presentation/audience/publicNativeMatrixCases';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CLOCK_SLOP_MS = 2000;
const INVOCATION_LIMIT_MS = 600000;
const ROUTE_LIMIT_MS = 12000;
// JsonReporter emits the runner duration in milliseconds without rounding. runTest
// measures beforeEach, the callback and afterEach/fixture cleanup with performance.now.
// Harness elapsedMs is a nested callback interval rounded to an integer. One millisecond
// covers that rounding and timer representation, not hooks: their overhead is permitted
// by the one-sided comparison. Wall-clock compatibility uses its separate existing bound.
const ASSERTION_DURATION_ROUNDING_MS = 1;
const COUNTERS = [
  'checkpoints',
  'slides',
  'decisions',
  'vertical',
  'invalidations',
  'commands',
] as const;
type Counters = Record<(typeof COUNTERS)[number], number>;
type Row = Record<string, unknown>;
interface Interval {
  startedAt: number;
  completedAt: number;
}
interface RouteEvidence extends Interval {
  route: string;
  group: string;
  counts: Counters;
  elapsedMs: number;
  surfaceCount: number;
  surfaceFingerprint: string;
}
class EvidenceError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function requireEvidence(value: unknown, code: string): asserts value {
  if (!value) throw new EvidenceError(code);
}
function object(value: unknown): Row {
  requireEvidence(value !== null && typeof value === 'object' && !Array.isArray(value), 'E_OBJECT');
  return value as Row;
}
function array(value: unknown): readonly unknown[] {
  requireEvidence(Array.isArray(value), 'E_ARRAY');
  return value;
}
function text(value: unknown): string {
  requireEvidence(typeof value === 'string' && value.length <= 4096, 'E_STRING');
  return value;
}
function number(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  requireEvidence(
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum,
    'E_NUMBER'
  );
  return value;
}
function assertionDuration(value: unknown): number {
  requireEvidence(
    typeof value === 'number' && Number.isFinite(value) && value >= 0,
    'E_REPORT_ASSERTION_DURATION'
  );
  return value;
}
function fields(row: Row, expected: readonly string[]): void {
  requireEvidence(
    matrixFingerprint(Object.keys(row).sort()) === matrixFingerprint([...expected].sort()),
    'E_FIELDS'
  );
}
function emptyDiagnostics(value: unknown): void {
  requireEvidence(
    value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0),
    'E_DIAGNOSTICS'
  );
}
function timestamp(value: unknown): number {
  requireEvidence(
    typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0 &&
      value <= Number.MAX_SAFE_INTEGER,
    'E_TIMESTAMP'
  );
  return value;
}
function interval(row: Row, maximum: number): Interval {
  const startedAt = timestamp(row.startedAt),
    completedAt = timestamp(row.completedAt);
  requireEvidence(
    startedAt > 0 && completedAt >= startedAt && completedAt - startedAt <= maximum,
    'E_INTERVAL'
  );
  return { startedAt, completedAt };
}
function inside(child: Interval, parent: Interval): void {
  requireEvidence(
    child.startedAt >= parent.startedAt - CLOCK_SLOP_MS &&
      child.completedAt <= parent.completedAt + CLOCK_SLOP_MS,
    'E_TIMING_COMPATIBILITY'
  );
}
function readBounded(path: string, limit: number): string {
  const stat = statSync(path);
  requireEvidence(stat.isFile() && stat.size > 0 && stat.size <= limit, 'E_INPUT_SIZE');
  const content = readFileSync(path, 'utf8');
  requireEvidence(Buffer.byteLength(content, 'utf8') <= limit, 'E_INPUT_SIZE');
  return content;
}
function readCounts(row: Row): Counters {
  return {
    checkpoints: number(row.checkpoints, 1000000),
    slides: number(row.slides, 1000000),
    decisions: number(row.decisions, 1000000),
    vertical: number(row.vertical, 1000000),
    invalidations: number(row.invalidations, 1000000),
    commands: number(row.commands, 1000000),
  };
}
function total(rows: readonly RouteEvidence[]): Counters {
  const totals: Counters = {
    checkpoints: 0,
    slides: 0,
    decisions: 0,
    vertical: 0,
    invalidations: 0,
    commands: 0,
  };
  for (const row of rows) for (const key of COUNTERS) totals[key] += row.counts[key];
  return totals;
}
function sourceTopology(): {
  fingerprint: string;
  shape: Record<keyof typeof PUBLIC_MATRIX_TOPOLOGY, number>;
} {
  const keys = new Set<string>();
  let slideScenes = 0,
    decisionScenes = 0,
    horizontal = 0,
    slideSurfaces = 0;
  for (const node of publicCandidate.nodes) {
    if (node.data.sceneMode !== 'slides') {
      decisionScenes++;
      keys.add(node.id + ':decision');
      continue;
    }
    slideScenes++;
    const deck = parseDeck(node.data.content);
    horizontal += deck.slides.length;
    deck.slides.forEach((slide, h) =>
      slide.stack.forEach((_surface, v) => {
        slideSurfaces++;
        keys.add(node.id + ':' + h + ':' + v);
      })
    );
  }
  const shape = { slideScenes, decisionScenes, horizontal, slideSurfaces };
  requireEvidence(
    matrixFingerprint(shape) === matrixFingerprint(PUBLIC_MATRIX_TOPOLOGY) && keys.size === 71,
    'E_SOURCE_TOPOLOGY'
  );
  return { fingerprint: matrixFingerprint([...keys].sort()), shape };
}

// Exactly one ordinary invocation covering the ten matrix entry files. No subprocesses or writes.
export function verifyPublicNativeMatrix(reportPath: string, telemetryPath: string) {
  assertPublicMatrixManifest();
  requireEvidence(resolve(reportPath) !== resolve(telemetryPath), 'E_INPUT_PAIR');
  const report = object(JSON.parse(readBounded(reportPath, 8 * 1024 * 1024)));
  const telemetry = readBounded(telemetryPath, 16 * 1024 * 1024);
  requireEvidence(telemetry.endsWith('\n'), 'E_TRUNCATED_TELEMETRY');
  requireEvidence(
    report.success === true &&
      report.numTotalTests === 119 &&
      report.numPassedTests === 119 &&
      report.numFailedTests === 0 &&
      report.numPendingTests === 0 &&
      report.numFailedTestSuites === 0,
    'E_REPORT_STATUS'
  );
  if (report.numTodoTests !== undefined)
    requireEvidence(report.numTodoTests === 0, 'E_REPORT_STATUS');
  emptyDiagnostics(report.unhandledErrors);
  emptyDiagnostics(report.errors);
  const reportStart = timestamp(report.startTime);
  requireEvidence(reportStart > 0, 'E_REPORT_TIME');
  const files = array(report.testResults);
  requireEvidence(files.length === 10, 'E_REPORT_FILE_COUNT');
  const fileIntervals = new Map<string, Interval>();
  const reportedRoutes = new Set<string>();
  const assertionDurations = new Map<string, number>();
  for (const value of files) {
    const file = object(value);
    const name = text(file.name);
    requireEvidence(isAbsolute(name), 'E_REPORT_FILE_NAME');
    const group = PUBLIC_MATRIX_GROUPS.find(
      (candidate) =>
        resolve(ROOT, 'src/lib/presentation/audience', candidate.fileName) === resolve(name)
    );
    requireEvidence(group && !fileIntervals.has(group.id), 'E_REPORT_FILE_IDENTITY');
    requireEvidence(file.status === 'passed', 'E_REPORT_FILE_STATUS');
    emptyDiagnostics(file.message);
    emptyDiagnostics(file.failureMessage);
    emptyDiagnostics(file.errors);
    const time = interval(
      { startedAt: file.startTime, completedAt: file.endTime },
      group.routes.length * ROUTE_LIMIT_MS + 30000
    );
    requireEvidence(
      time.startedAt >= reportStart - CLOCK_SLOP_MS &&
        time.completedAt <= reportStart + INVOCATION_LIMIT_MS + CLOCK_SLOP_MS,
      'E_REPORT_TIME'
    );
    fileIntervals.set(group.id, time);
    const assertions = array(file.assertionResults);
    requireEvidence(assertions.length === group.routes.length, 'E_REPORT_ASSERTION_COUNT');
    for (const value of assertions) {
      const assertion = object(value);
      requireEvidence(assertion.status === 'passed', 'E_REPORT_ASSERTION_STATUS');
      emptyDiagnostics(assertion.failureMessages);
      const route = group.routes.find(
        (candidate) => publicMatrixCaseTitle(candidate) === assertion.title
      );
      requireEvidence(route && !reportedRoutes.has(route.name), 'E_REPORT_ROUTE_IDENTITY');
      const duration = assertionDuration(assertion.duration);
      // Reporter file bounds are min(test.startTime) and max(startTime + duration).
      // Subtracting epoch-millisecond bounds can lose fractional timer precision.
      requireEvidence(
        duration <= time.completedAt - time.startedAt + ASSERTION_DURATION_ROUNDING_MS,
        'E_REPORT_ASSERTION_DURATION_WINDOW'
      );
      assertionDurations.set(route.name, duration);
      reportedRoutes.add(route.name);
      if (assertion.retryReasons !== undefined) emptyDiagnostics(assertion.retryReasons);
    }
  }
  requireEvidence(
    reportedRoutes.size === 119 &&
      PUBLIC_MATRIX_ROUTES.every((route) => reportedRoutes.has(route.name)),
    'E_REPORT_ROUTE_SET'
  );
  const sourceFingerprint = matrixFingerprint(publicCandidate);
  const suiteFingerprint = matrixFingerprint(
    PUBLIC_MATRIX_TARGETS.map((path) => [
      path,
      matrixFingerprint(readFileSync(resolve(ROOT, path), 'utf8')),
    ])
  );
  const topology = sourceTopology();
  function fingerprints(row: Row): void {
    requireEvidence(
      row.sourceFingerprint === sourceFingerprint &&
        row.definitionFingerprint === PUBLIC_MATRIX_DEFINITION_FINGERPRINT &&
        row.suiteFingerprint === suiteFingerprint,
      'E_FINGERPRINT'
    );
  }
  const routes = new Map<string, RouteEvidence>();
  const groups = new Map<string, Row>();
  for (const line of telemetry.split('\n')) {
    if (!line.includes('PUBLIC_NATIVE_')) continue;
    const match = /^(PUBLIC_NATIVE_ROUTE|PUBLIC_NATIVE_GROUP) (\{.*\})$/.exec(line);
    requireEvidence(match, 'E_TELEMETRY_RECORD');
    const row = object(JSON.parse(match[2]));
    fingerprints(row);
    const group = PUBLIC_MATRIX_GROUPS.find((candidate) => candidate.id === row.group);
    requireEvidence(group, 'E_TELEMETRY_GROUP');
    if (match[1] === 'PUBLIC_NATIVE_GROUP') {
      fields(row, [
        'group',
        'routes',
        'successful',
        ...COUNTERS,
        'shape',
        'sourceStructuralCheckpoints',
        'uniqueNativeCheckpoints',
        'unionFingerprint',
        'witness',
        'sourceFingerprint',
        'definitionFingerprint',
        'suiteFingerprint',
        'startedAt',
        'completedAt',
      ]);
      requireEvidence(!groups.has(group.id), 'E_DUPLICATE_GROUP');
      requireEvidence(
        group.routes.every((route) => routes.has(route.name)),
        'E_GROUP_BEFORE_ROUTES'
      );
      groups.set(group.id, row);
      continue;
    }
    fields(row, [
      'group',
      'route',
      'globalIndex',
      'startedAt',
      'completedAt',
      'sourceFingerprint',
      'definitionFingerprint',
      'suiteFingerprint',
      'surfaceCount',
      'surfaceFingerprint',
      'family',
      ...COUNTERS,
      'elapsedMs',
    ]);
    const route = group.routes.find((candidate) => candidate.name === row.route);
    requireEvidence(route && !routes.has(route.name) && !groups.has(group.id), 'E_TELEMETRY_ROUTE');
    requireEvidence(
      row.globalIndex === route.globalIndex &&
        row.family === route.family &&
        reportedRoutes.has(route.name),
      'E_ROUTE_METADATA'
    );
    const time = interval(row, ROUTE_LIMIT_MS + CLOCK_SLOP_MS);
    const fileTime = fileIntervals.get(group.id);
    requireEvidence(fileTime, 'E_MISSING_FILE');
    inside(time, fileTime);
    const counts = readCounts(row);
    requireEvidence(
      counts.checkpoints > 0 &&
        counts.checkpoints <= 71 &&
        counts.checkpoints === counts.slides + counts.decisions &&
        counts.commands === counts.checkpoints - 1 &&
        counts.commands <= 128 &&
        counts.slides <= 51 &&
        counts.decisions <= 20 &&
        counts.vertical <= 2 &&
        counts.vertical <= counts.slides &&
        counts.invalidations >= counts.commands,
      'E_ROUTE_COUNTS'
    );
    const surfaceCount = number(row.surfaceCount, 71),
      surfaceFingerprint = text(row.surfaceFingerprint);
    requireEvidence(
      surfaceCount === counts.checkpoints && /^[a-f0-9]{64}$/.test(surfaceFingerprint),
      'E_ROUTE_SURFACES'
    );
    const elapsedMs = number(row.elapsedMs, ROUTE_LIMIT_MS + CLOCK_SLOP_MS);
    const duration = assertionDurations.get(route.name);
    requireEvidence(
      duration !== undefined && elapsedMs <= duration + ASSERTION_DURATION_ROUNDING_MS,
      'E_ROUTE_ASSERTION_DURATION'
    );
    requireEvidence(
      Math.abs(elapsedMs - (time.completedAt - time.startedAt)) <= CLOCK_SLOP_MS,
      'E_ROUTE_DURATION'
    );
    routes.set(route.name, {
      route: route.name,
      group: group.id,
      ...time,
      counts,
      elapsedMs,
      surfaceCount,
      surfaceFingerprint,
    });
  }
  requireEvidence(routes.size === 119 && groups.size === 10, 'E_TELEMETRY_COMPLETENESS');
  for (const group of PUBLIC_MATRIX_GROUPS) {
    const row = groups.get(group.id),
      fileTime = fileIntervals.get(group.id);
    requireEvidence(row && fileTime, 'E_MISSING_GROUP');
    const ids = array(row.routes).map(text).sort();
    requireEvidence(
      matrixFingerprint(ids) ===
        matrixFingerprint(group.routes.map((route) => route.name).sort()) &&
        row.successful === group.routes.length,
      'E_GROUP_ROUTE_SET'
    );
    const groupRoutes = group.routes.map((route) => {
      const result = routes.get(route.name);
      requireEvidence(result && result.group === group.id, 'E_GROUP_ROUTE_IDENTITY');
      return result;
    });
    const measured = total(groupRoutes),
      declared = readCounts(row);
    requireEvidence(
      COUNTERS.every((key) => measured[key] === declared[key]),
      'E_GROUP_TOTALS'
    );
    const shape = object(row.shape);
    fields(shape, ['slideScenes', 'decisionScenes', 'horizontal', 'slideSurfaces']);
    requireEvidence(
      Object.entries(topology.shape).every(([key, value]) => shape[key] === value) &&
        row.sourceStructuralCheckpoints === 71 &&
        row.uniqueNativeCheckpoints === 71 &&
        row.unionFingerprint === topology.fingerprint,
      'E_GROUP_TOPOLOGY'
    );
    const witness = object(row.witness),
      actualWitness = routes.get(group.witness);
    fields(witness, ['route', 'surfaceCount', 'surfaceFingerprint']);
    requireEvidence(
      actualWitness &&
        witness.route === group.witness &&
        witness.surfaceCount === 71 &&
        witness.surfaceFingerprint === topology.fingerprint &&
        actualWitness.surfaceCount === 71 &&
        actualWitness.surfaceFingerprint === topology.fingerprint,
      'E_GROUP_WITNESS'
    );
    const time = interval(row, group.routes.length * ROUTE_LIMIT_MS + 30000);
    inside(time, fileTime);
    for (const route of groupRoutes) inside(route, time);
    const ordered = [...groupRoutes].sort((a, b) => a.startedAt - b.startedAt);
    for (let i = 1; i < ordered.length; i++)
      requireEvidence(
        ordered[i].startedAt >= ordered[i - 1].completedAt - CLOCK_SLOP_MS,
        'E_ROUTE_OVERLAP'
      );
  }
  const results = [...routes.values()];
  const completedAt = Math.max(...[...fileIntervals.values()].map((time) => time.completedAt));
  return {
    routes: results.length,
    groups: groups.size,
    ...total(results),
    uniqueNativeCheckpoints: Math.max(
      ...[...groups.values()].map((group) => number(group.uniqueNativeCheckpoints, 71))
    ),
    routeElapsedMs: results.reduce((sum, route) => sum + route.elapsedMs, 0),
    reporterElapsedMs: completedAt - reportStart,
    sourceFingerprint,
    definitionFingerprint: PUBLIC_MATRIX_DEFINITION_FINGERPRINT,
    suiteFingerprint,
  };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    requireEvidence(args.length === 2, 'E_ARGUMENTS');
    const result = verifyPublicNativeMatrix(args[0], args[1]);
    process.stdout.write('PUBLIC_NATIVE_MATRIX_VERIFIED ' + JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write(
      'PUBLIC_NATIVE_MATRIX_REJECTED ' +
        (error instanceof EvidenceError ? error.code : 'E_READ_OR_PARSE') +
        '\n'
    );
    process.exitCode = 1;
  }
}
