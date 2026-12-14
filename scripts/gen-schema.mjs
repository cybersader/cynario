// Generates schemas/cynario-v3.schema.json (JSON Schema draft 2020-12) from the
// TypeScript source of truth (src/types/scenario.ts → CynarioFile, which pulls
// in the LogicNode/Action AST from src/lib/logic/types.ts). The .cynario file
// format has no other normative artifact — this schema IS the contract a
// third-party tool reads/writes against, so it must be generated from the types,
// never hand-edited. Run `bun run gen:schema` after changing either types file.
//
//   node scripts/gen-schema.mjs           # write the committed schema
//   node scripts/gen-schema.mjs --check   # drift guard: regenerate to memory,
//                                          # diff against the committed file,
//                                          # exit 1 if they differ (for CI)
//
// The generator emits draft-07 with a `definitions` map; we retarget it to
// draft 2020-12 and rename `definitions` → `$defs` (the 2020-12 idiom). That
// transform is the only post-processing — the shape stays whatever the types
// dictate.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { createGenerator } from 'ts-json-schema-generator';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = `${root}schemas/cynario-v3.schema.json`;
const DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema';
const CANONICAL_SCHEMA_ID = 'https://cynar.io/schemas/cynario-v3.schema.json';

async function generate() {
  const schema = createGenerator({
    path: `${root}src/types/scenario.ts`,
    tsconfig: `${root}tsconfig.json`,
    type: 'CynarioFile',
    additionalProperties: false, // reject unknown keys — matches importScenario's fail-closed posture
    topRef: true,
  }).createSchema('CynarioFile');

  // Retarget draft-07 → 2020-12 and rename the definitions map to `$defs`.
  const retargeted = JSON.parse(JSON.stringify(schema).replaceAll('#/definitions/', '#/$defs/'));
  retargeted.$schema = DRAFT_2020_12;
  retargeted.$id = CANONICAL_SCHEMA_ID;
  if (retargeted.definitions) {
    retargeted.$defs = retargeted.definitions;
    delete retargeted.definitions;
  }
  normalizeDeprecated(retargeted);
  return format(JSON.stringify(retargeted), { parser: 'json' });
}

// The generator carries an `@deprecated <text>` JSDoc through as a string, but
// draft 2020-12 types `deprecated` as a boolean. Fold the text into
// `description` (so third-party readers still see why it's legacy) and set the
// flag to the boolean the meta-schema expects.
function normalizeDeprecated(node) {
  if (Array.isArray(node)) {
    node.forEach(normalizeDeprecated);
    return;
  }
  if (node && typeof node === 'object') {
    if (typeof node.deprecated === 'string') {
      const note = node.deprecated.trim();
      node.description = node.description ? `${node.description}\n\nDeprecated: ${note}` : note;
      node.deprecated = true;
    }
    for (const value of Object.values(node)) normalizeDeprecated(value);
  }
}

const generated = await generate();

if (process.argv.includes('--check')) {
  let committed;
  try {
    committed = readFileSync(OUT, 'utf8');
  } catch {
    console.error(`Schema not found at ${OUT}. Run: bun run gen:schema`);
    process.exit(1);
  }
  if (committed !== generated) {
    console.error(
      'Schema drift: schemas/cynario-v3.schema.json is stale relative to the\n' +
        'TypeScript types. Regenerate and commit it: bun run gen:schema'
    );
    process.exit(1);
  }
  console.log('Schema is in sync with the types.');
} else {
  writeFileSync(OUT, generated);
  console.log(`Wrote ${OUT}`);
}
