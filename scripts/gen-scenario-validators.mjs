/* global console, process */
// Generates committed CSP-safe validators for the untrusted Scenario change-set
// wire contract and the exact CurrentScenario projection. AJV is intentionally
// confined to this Node-only generator: browser code imports only the generated
// standalone module.
//
//   node scripts/gen-scenario-validators.mjs
//   node scripts/gen-scenario-validators.mjs --check
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCENARIO_SCHEMA_PATH = resolve(root, 'schemas/cynario-v3.schema.json');
const CHANGE_SCHEMA_PATH = resolve(root, 'schemas/cynario-scenario-change-v1.schema.json');
const GENERATED_JS_PATH = resolve(
  root,
  'src/lib/scenarioChanges/generated/validators.generated.js'
);
const GENERATED_TYPES_PATH = resolve(
  root,
  'src/lib/scenarioChanges/generated/validators.generated.d.ts'
);
const CURRENT_SCENARIO_VALIDATOR_ID = 'https://cynar.io/schemas/current-scenario-validator.json';
const GENERATOR_CONTRACT_VERSION = 1;

const AJV_OPTIONS = {
  allErrors: true,
  strict: false,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  code: {
    source: true,
    esm: true,
    lines: true,
    optimize: true,
  },
};

function replaceExactlyOnce(source, pattern, replacement, label) {
  const matches = source.match(pattern) ?? [];
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one ${label} helper in standalone output; found ${matches.length}.`
    );
  }
  return source.replace(pattern, replacement);
}

function inlineRuntimeHelpers(source) {
  let output = replaceExactlyOnce(
    source,
    /const (func\d+) = require\("ajv\/dist\/runtime\/equal"\)\.default;/g,
    `const $1 = function equal(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (a.constructor !== b.constructor) return false;
    let length;
    let index;
    let keys;
    if (Array.isArray(a)) {
      length = a.length;
      if (length !== b.length) return false;
      for (index = length; index-- !== 0; ) {
        if (!equal(a[index], b[index])) return false;
      }
      return true;
    }
    if (a.constructor === RegExp) return a.source === b.source && a.flags === b.flags;
    if (a.valueOf !== Object.prototype.valueOf) return a.valueOf() === b.valueOf();
    if (a.toString !== Object.prototype.toString) return a.toString() === b.toString();
    keys = Object.keys(a);
    length = keys.length;
    if (length !== Object.keys(b).length) return false;
    for (index = length; index-- !== 0; ) {
      if (!Object.prototype.hasOwnProperty.call(b, keys[index])) return false;
    }
    for (index = length; index-- !== 0; ) {
      const key = keys[index];
      if (!equal(a[key], b[key])) return false;
    }
    return true;
  }
  return a !== a && b !== b;
};`,
    'deep-equality'
  );

  output = replaceExactlyOnce(
    output,
    /const (func\d+) = require\("ajv\/dist\/runtime\/ucs2length"\)\.default;/g,
    `const $1 = function ucs2length(value) {
  const length = value.length;
  let codeUnits = 0;
  let position = 0;
  let codePoint;
  while (position < length) {
    codeUnits++;
    codePoint = value.charCodeAt(position++);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && position < length) {
      codePoint = value.charCodeAt(position);
      if ((codePoint & 0xfc00) === 0xdc00) position++;
    }
  }
  return codeUnits;
};`,
    'Unicode-length'
  );

  return output;
}

function assertCspSafe(source) {
  const forbidden = [
    ['eval call', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
    ['Function constructor call', /\bFunction\s*\(/],
    ['runtime require', /\brequire\s*\(/],
    ['runtime import', /\bimport\s+(?:[^"'`;]*?\s+from\s+)?["']/],
  ];
  for (const [label, pattern] of forbidden) {
    if (pattern.test(source)) throw new Error(`Generated validator contains forbidden ${label}.`);
  }
}

function generate() {
  const scenarioSchemaText = readFileSync(SCENARIO_SCHEMA_PATH, 'utf8');
  const changeSchemaText = readFileSync(CHANGE_SCHEMA_PATH, 'utf8');
  const scenarioSchema = JSON.parse(scenarioSchemaText);
  const changeSchema = JSON.parse(changeSchemaText);
  const currentScenarioProjection = {
    $id: CURRENT_SCENARIO_VALIDATOR_ID,
    $ref: `${scenarioSchema.$id}#/$defs/CurrentScenario`,
  };
  const ajvVersion = require('ajv/package.json').version;

  const ajv = new Ajv2020(AJV_OPTIONS);
  ajv.addSchema(scenarioSchema);
  ajv.addSchema(changeSchema);
  ajv.addSchema(currentScenarioProjection);

  let source = standaloneCode(ajv, {
    validateScenarioChangeContract: changeSchema.$id,
    validateCurrentScenarioContract: currentScenarioProjection.$id,
  });
  source = inlineRuntimeHelpers(source);
  assertCspSafe(source);

  const inputHash = createHash('sha256')
    .update(
      JSON.stringify({
        generatorContractVersion: GENERATOR_CONTRACT_VERSION,
        ajvVersion,
        ajvOptions: AJV_OPTIONS,
        currentScenarioProjection,
      })
    )
    .update('\0')
    .update(scenarioSchemaText)
    .update('\0')
    .update(changeSchemaText)
    .digest('hex');
  const generatedNotice = `// @generated by scripts/gen-scenario-validators.mjs; do not edit.\n// inputs-sha256: ${inputHash}`;

  const js = `/* eslint-disable */\n${generatedNotice}\n${source.trim()}\n`;
  const types = `${generatedNotice}\nimport type { CurrentScenario } from '@/types/scenario';\nimport type { ScenarioChangeSetV1 } from '@/types/scenarioChange';\n\nexport interface StandaloneValidationError {\n  instancePath: string;\n  schemaPath: string;\n  keyword: string;\n  params: Record<string, unknown>;\n  message?: string;\n}\n\nexport interface StandaloneValidateFunction<T> {\n  (value: unknown): value is T;\n  errors: StandaloneValidationError[] | null;\n}\n\nexport const validateScenarioChangeContract: StandaloneValidateFunction<ScenarioChangeSetV1>;\nexport const validateCurrentScenarioContract: StandaloneValidateFunction<CurrentScenario>;\n`;

  return { js, types };
}

const generated = generate();
const outputs = [
  [GENERATED_JS_PATH, generated.js],
  [GENERATED_TYPES_PATH, generated.types],
];

if (process.argv.includes('--check')) {
  const stale = [];
  for (const [path, expected] of outputs) {
    let committed;
    try {
      committed = readFileSync(path, 'utf8');
    } catch {
      stale.push(path);
      continue;
    }
    if (committed !== expected) stale.push(path);
  }
  if (stale.length > 0) {
    console.error(
      `Standalone validator drift: ${stale.join(', ')}. Regenerate and commit with: bun run gen:validators`
    );
    process.exit(1);
  }
  console.log('Standalone Scenario validators are in sync and CSP-safe.');
} else {
  mkdirSync(dirname(GENERATED_JS_PATH), { recursive: true });
  for (const [path, content] of outputs) writeFileSync(path, content);
  console.log(`Wrote ${outputs.map(([path]) => path).join(' and ')}`);
}
