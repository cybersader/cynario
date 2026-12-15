import { createHash } from 'node:crypto';
interface PublicMatrixRoute {
  name: string;
  family: 'setup' | 'posture' | 'history';
  outputs: readonly string[];
  pilot: boolean;
}

const publicMatrixRoutes: PublicMatrixRoute[] = [];
const matrixLenses = ['lens_technical', 'lens_executive', 'lens_hybrid'] as const;
const matrixOrganizations = ['org_small', 'org_mid', 'org_large'] as const;
const matrixDepths = ['depth_core', 'depth_deep', 'depth_full'] as const;
const matrixContexts = ['context_group', 'context_individual'] as const;
for (const lens of matrixLenses)
  for (const organization of matrixOrganizations)
    for (const depth of matrixDepths)
      for (const context of matrixContexts) {
        const ordinal = publicMatrixRoutes.length;
        publicMatrixRoutes.push({
          name: 'setup-' + String(ordinal).padStart(2, '0'),
          family: 'setup',
          outputs: [lens, organization, depth, context],
          pilot: ordinal === 0,
        });
      }
let postureOrdinal = 0;
for (const containment of [
  'contain_both',
  'contain_staged',
  'contain_host',
  'contain_identity',
  'contain_monitor',
])
  for (const communications of ['comms_bounded', 'comms_certain', 'comms_wait'])
    for (const recovery of ['restore_gated', 'restore_early', 'restore_hold']) {
      const ordinal = postureOrdinal++;
      publicMatrixRoutes.push({
        name: 'posture-' + String(ordinal).padStart(2, '0'),
        family: 'posture',
        outputs: [
          'lens_hybrid',
          'org_mid',
          'depth_full',
          'context_group',
          containment,
          communications,
          recovery,
        ],
        pilot: ordinal === 44,
      });
    }
const coordinationHistories = [
  ['protected', 'verify_now'],
  ['protected', 'verify_later'],
  ['ordinary', 'verify_now'],
  ['ordinary', 'verify_later'],
] as const;
const declarationHistories = [
  ['declare', 'declaration_maintain'],
  ['investigate', 'declaration_now'],
  ['investigate', 'declaration_retain'],
  ['operations', 'declaration_now'],
  ['operations', 'declaration_retain'],
] as const;
let historyOrdinal = 0;
for (const coordination of coordinationHistories)
  for (const declaration of declarationHistories) {
    const ordinal = historyOrdinal++;
    const sampleFraud = ordinal % 4,
      supportRecord = (ordinal + 1) % 4,
      environmentHandoff = (ordinal + Math.floor(ordinal / 4)) % 4;
    publicMatrixRoutes.push({
      name: 'history-' + String(ordinal).padStart(2, '0'),
      family: 'history',
      pilot: ordinal === 19,
      outputs: [
        matrixLenses[ordinal % 3],
        matrixOrganizations[Math.floor(ordinal / 3) % 3],
        'depth_full',
        'context_group',
        ...coordination,
        ...declaration,
        ['sample_validate', 'sample_defer'][sampleFraud & 1],
        ['fraud_join', 'fraud_separate'][(sampleFraud >> 1) & 1],
        ['support_now', 'support_defer'][supportRecord & 1],
        ['record_create', 'record_messages'][(supportRecord >> 1) & 1],
        ['env_yes', 'env_no'][environmentHandoff & 1],
        ['handoff_clear', 'handoff_gap'][(environmentHandoff >> 1) & 1],
        ['continuity_manual', 'continuity_pause'][ordinal % 2],
      ],
    });
  }

export function matrixFingerprint(value: unknown): string {
  return createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
}

export function matrixRequire(value: unknown, code: string): asserts value {
  if (!value) throw new Error('public-native-' + code);
}
export const PUBLIC_MATRIX_ROUTES = Object.freeze(
  publicMatrixRoutes.map((route, globalIndex) =>
    Object.freeze({ ...route, outputs: Object.freeze([...route.outputs]), globalIndex })
  )
);
const GROUP_SEEDS = [
  { id: '01', start: 0, end: 12, witness: 'setup-04' },
  { id: '02', start: 12, end: 24, witness: 'setup-16' },
  { id: '03', start: 24, end: 36, witness: 'setup-28' },
  { id: '04', start: 36, end: 48, witness: 'setup-40' },
  { id: '05', start: 48, end: 60, witness: 'setup-52' },
  { id: '06', start: 60, end: 72, witness: 'posture-06' },
  { id: '07', start: 72, end: 84, witness: 'posture-18' },
  { id: '08', start: 84, end: 96, witness: 'posture-30' },
  { id: '09', start: 96, end: 108, witness: 'posture-44' },
  { id: '10', start: 108, end: 119, witness: 'history-19' },
] as const;
export type PublicMatrixGroupId = (typeof GROUP_SEEDS)[number]['id'];
export const PUBLIC_MATRIX_GROUPS = Object.freeze(
  GROUP_SEEDS.map((seed) =>
    Object.freeze({
      ...seed,
      fileName: 'publicNativeMatrix.group' + seed.id + '.test.ts',
      routes: Object.freeze(PUBLIC_MATRIX_ROUTES.slice(seed.start, seed.end)),
    })
  )
);
export const PUBLIC_MATRIX_TOPOLOGY = Object.freeze({
  slideScenes: 18,
  decisionScenes: 20,
  horizontal: 49,
  slideSurfaces: 51,
});
export const PUBLIC_MATRIX_TARGETS = Object.freeze([
  'src/lib/presentation/audience/bridge.test.ts',
  'src/lib/presentation/audience/publicNativeMatrixCases.ts',
  'src/lib/presentation/audience/publicNativeMatrixHarness.ts',
  ...PUBLIC_MATRIX_GROUPS.map((group) => 'src/lib/presentation/audience/' + group.fileName),
  'scripts/verify-public-native-matrix.ts',
]);
export const PUBLIC_MATRIX_DEFINITION_FINGERPRINT = matrixFingerprint({
  version: 1,
  routes: PUBLIC_MATRIX_ROUTES,
  groups: PUBLIC_MATRIX_GROUPS,
  topology: PUBLIC_MATRIX_TOPOLOGY,
});
export const publicMatrixGroupTitle = (id: string) => 'public native projection matrix group-' + id;
export const publicMatrixCaseTitle = (route: { name: string; pilot: boolean }) =>
  route.name + (route.pilot ? ' [pilot]' : '');
export function assertPublicMatrixManifest(): void {
  const expectedIds = [
    ['setup', 54],
    ['posture', 45],
    ['history', 20],
  ].flatMap(([family, count]) =>
    Array.from(
      { length: Number(count) },
      (_, index) => family + '-' + String(index).padStart(2, '0')
    )
  );
  matrixRequire(
    PUBLIC_MATRIX_ROUTES.length === 119 &&
      new Set(PUBLIC_MATRIX_ROUTES.map((route) => route.name)).size === 119,
    'manifest-route-count'
  );
  matrixRequire(
    PUBLIC_MATRIX_ROUTES.every(
      (route, index) =>
        route.name === expectedIds[index] &&
        route.globalIndex === index &&
        route.family === route.name.split('-')[0]
    ),
    'manifest-route-order'
  );
  const flattened = PUBLIC_MATRIX_GROUPS.flatMap((group) =>
    group.routes.map((route) => route.name)
  );
  matrixRequire(
    matrixFingerprint(flattened) === matrixFingerprint(expectedIds),
    'manifest-partition'
  );
  matrixRequire(
    PUBLIC_MATRIX_GROUPS.length === 10 &&
      new Set(PUBLIC_MATRIX_GROUPS.map((group) => group.fileName)).size === 10,
    'manifest-group-count'
  );
  for (const [index, group] of PUBLIC_MATRIX_GROUPS.entries()) {
    matrixRequire(
      group.start === index * 12 &&
        group.end === Math.min(group.start + 12, 119) &&
        group.routes.length === (index === 9 ? 11 : 12),
      'manifest-group-size'
    );
    matrixRequire(
      group.routes.some(
        (route) => route.name === group.witness && route.outputs.includes('depth_full')
      ),
      'manifest-witness'
    );
  }
  matrixRequire(
    PUBLIC_MATRIX_TARGETS.length === 14 && new Set(PUBLIC_MATRIX_TARGETS).size === 14,
    'manifest-target-count'
  );
}
