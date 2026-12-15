import { BUILD_GUIDANCE, BUILD_EXAMPLE, SVG_BUILD_EXAMPLE, FIT_GUIDANCE } from '@/lib/slides/marks';
import scenarioSchemaText from '../../../schemas/cynario-v3.schema.json?raw';
import scenarioChangeSchemaText from '../../../schemas/cynario-scenario-change-v1.schema.json?raw';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import {
  SCENARIO_CHANGE_FORMAT,
  SUPPORTED_SCENARIO_CHANGE_OPERATIONS,
  type ScenarioChangeSetV1,
} from '@/types/scenarioChange';

type JsonObject = Record<string, unknown>;

interface SchemaObject extends JsonObject {
  $id?: string;
  $defs?: Record<string, JsonObject>;
}

export const CURRENT_SCENARIO_SCHEMA_TEXT = scenarioSchemaText;

/** A slide graphic that follows the viewer's Slide colors setting. */
export const SVG_COLOR_EXAMPLE = `<svg viewBox="0 0 200 60" role="img" aria-label="Badge reader sends events to the door log">
  <rect x="4" y="10" width="80" height="40" rx="6" fill="currentColor" fill-opacity="0.12" stroke="currentColor"/>
  <text x="44" y="35" text-anchor="middle" fill="currentColor">Reader</text>
  <path d="M84 30h32" fill="none" stroke="currentColor" stroke-width="2" stroke-opacity="0.6"/>
  <rect x="116" y="10" width="80" height="40" rx="6" fill="none" stroke="currentColor"/>
  <text x="156" y="35" text-anchor="middle" fill="currentColor">Door log</text>
</svg>`;

export const SLIDE_COLOR_GUIDANCE = `Slide colors: layout matters more than color, so spend your effort on fit and structure first. Use color intentionally: a few meaningful colors (for example one accent, and status colors for risk or success) are fine, chosen so they read on both light and dark backgrounds. Viewers can switch View to Use app colors (light, dark or high contrast); slide text follows that on its own, and inline SVG drawn in currentColor follows it too, which is a good default for neutral lines, outlines and labels. Avoid painting a full background behind a slide unless the design needs it, and keep enough contrast for text on any color you place behind it. When editing an existing Scenario, keep colors that carry meaning, and only change colors that are unreadable or clash with the viewer's light or dark choice.

SVG color example: two boxes and a link that follow the viewer's colors.
${SVG_COLOR_EXAMPLE}`;

export const SLIDE_FIT_GUIDANCE = `Slide fit: each slide should fit on one 16:9 screen without scrolling. Viewers pick a Slide size in the View menu, and a slide that fits one screen looks right at every size. Give each slide one main idea: a title, then either one diagram or a short list, not both at full size. Keep diagrams compact with a wide viewBox (for example 960 by 400) rather than a tall one, and put long explanations in presenter notes (<aside class="notes">), in a later build step, or on the next slide. Sizing, so every Slide size works on every screen: use at most one diagram or image per slide. Do not set fixed pixel widths or heights on containers, images or SVG. Let SVG scale from its viewBox, with no width or height in px on the svg element itself (shapes inside the viewBox keep theirs). Give images no fixed width or height. Do not set fixed heights or min-heights. Use relative sizes only through the briefing theme classes. Do not set fixed pixel padding, margins or gaps on slide elements. Spacing comes from the briefing classes and the theme, which use em units, so it scales with Text size and Fit all. Text sizes come from the theme and the viewer's Text size, so never set a font size on a slide. When editing an existing Scenario, split or trim any slide that needs scrolling, keep its content and order, remove fixed pixel sizes, padding, margins and gaps found on slides, and list the slides you changed in the change summary or your reply. Build steps: keep a slide's layout the same on every step. Later steps reveal content in places already reserved for it (a list item, a table row, a part of the diagram), instead of adding new rows or blocks that push other content down.

${FIT_GUIDANCE}`;

export const SCENE_MODE_VISUALS_GUIDANCE = `Visual Scenes: styling, layout and motion only render in Slides mode (\`sceneMode: "slides"\`). That covers the briefing theme classes (cards, timelines, callouts), inline SVG diagrams, build steps and motion marks, presenter notes, and the View menu's Slide colors and Slide size. A Scene in Decision mode (\`sceneMode: "decision"\`) shows plain text and its choice buttons, so do not put styled HTML, timelines or animation there. When a decision needs visuals, make it a Slides Scene and keep its choices: button outputs on a Slides Scene appear as choice buttons after the last slide, and each one still connects to its own Path. When editing an existing Scenario, convert a Decision Scene that carries styled or visual content to Slides mode with the same outputs and Paths, and list the Scenes you converted in the change summary or your reply. Full guide for authors and agents: https://cynar.io/docs/slides-for-ai`;

export const SLIDE_CONTENT_GUIDANCE = `Use inline SVG in Scene or slide content only within the [What slides accept](https://cynar.io/docs/slides-for-ai#what-slides-accept) rules. ${BUILD_GUIDANCE} HTML example: ${BUILD_EXAMPLE}

SVG example: draw one route segment per click.
${SVG_BUILD_EXAMPLE}

${SLIDE_FIT_GUIDANCE}

${SCENE_MODE_VISUALS_GUIDANCE}

${SLIDE_COLOR_GUIDANCE}`;

/**
 * The committed change-set schema reuses current Scenario definitions when Ajv
 * registers both schemas. Portable AI packages receive one change-set schema,
 * so inline exactly its transitive Scenario definitions and rewrite refs locally.
 */
function standaloneScenarioChangeSchema(): string {
  const scenarioSchema = JSON.parse(scenarioSchemaText) as SchemaObject;
  const changeSchema = JSON.parse(scenarioChangeSchemaText) as SchemaObject;
  const root = structuredClone(changeSchema);
  const defs = (root.$defs ??= {});
  const scenarioSchemaId = scenarioSchema.$id;
  if (!scenarioSchemaId || !scenarioSchema.$defs) {
    throw new Error('The current Scenario schema cannot resolve change-set references.');
  }
  const externalPrefix = `${scenarioSchemaId}#/$defs/`;
  const imported = new Set<string>();

  const importScenarioDef = (name: string): void => {
    if (Object.hasOwn(defs, name) || imported.has(name)) return;
    const source = scenarioSchema.$defs?.[name];
    if (!source) {
      throw new Error(`Scenario change-set schema references missing definition ${name}.`);
    }
    imported.add(name);
    const copy = structuredClone(source);
    defs[name] = copy;
    rewriteRefs(copy);
  };

  const rewriteRefs = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) rewriteRefs(item);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const record = value as JsonObject;
    const ref = record.$ref;
    if (typeof ref === 'string') {
      if (ref.startsWith(externalPrefix)) {
        const name = ref.slice(externalPrefix.length);
        record.$ref = `#/$defs/${name}`;
        importScenarioDef(name);
      } else if (ref.startsWith('#/$defs/')) {
        const name = ref.slice('#/$defs/'.length);
        if (!Object.hasOwn(defs, name)) importScenarioDef(name);
      }
    }
    for (const child of Object.values(record)) rewriteRefs(child);
  };

  rewriteRefs(root);
  return `${JSON.stringify(root, null, 2)}\n`;
}

export const STANDALONE_SCENARIO_CHANGE_SCHEMA_TEXT = standaloneScenarioChangeSchema();

export function createAiContextChangeSetExample(): ScenarioChangeSetV1 {
  return {
    format: SCENARIO_CHANGE_FORMAT,
    changeId: '50000000-0000-4000-8000-000000000001',
    batchId: '50000000-0000-4000-8000-000000000002',
    sequence: 1,
    dependsOn: [],
    created: '2026-01-01T00:05:00.000Z',
    summary: 'Clarify the opening and add a reporting branch',
    target: {
      scenarioId: '50000000-0000-4000-8000-000000000003',
      schemaVersion: SCHEMA_VERSION,
      baseFingerprint: `sha256-${'0'.repeat(64)}`,
    },
    operations: [
      {
        operationId: '50000000-0000-4000-8000-000000000004',
        op: 'scene.update',
        sceneId: '20000000-0000-4000-8000-000000000001',
        set: { title: 'An unexpected supplier message arrives' },
      },
      {
        operationId: '50000000-0000-4000-8000-000000000005',
        op: 'scene.add',
        scene: {
          id: '50000000-0000-4000-8000-000000000006',
          type: 'outcome',
          position: { x: 0, y: 420 },
          data: {
            title: 'Reported for review',
            content: 'You preserved the message and used the approved reporting route.',
            contentType: 'markdown',
            sceneMode: 'decision',
            outputs: [],
          },
        },
      },
      {
        operationId: '50000000-0000-4000-8000-000000000007',
        op: 'output.add',
        sceneId: '20000000-0000-4000-8000-000000000001',
        output: {
          id: '50000000-0000-4000-8000-000000000008',
          type: 'button',
          label: 'Report it for review',
          order: 2,
        },
      },
      {
        operationId: '50000000-0000-4000-8000-000000000009',
        op: 'path.connect',
        path: {
          id: '50000000-0000-4000-8000-000000000010',
          fromSceneId: '20000000-0000-4000-8000-000000000001',
          outputId: '50000000-0000-4000-8000-000000000008',
          toSceneId: '50000000-0000-4000-8000-000000000006',
        },
      },
    ],
  };
}

const builderCanvasAppearance = `## Builder canvas appearance

- Leave \`data.visualPreset\` unset to infer a preset from the Scene. Set it to change the canvas color and icon, not the entry Scene, Paths, or outcomes.
- \`start\`: purple play icon; \`decision\`: blue question mark; \`passthrough\`: slate info icon.
- \`terminal\`: gray stop icon for an unclassified ending; \`success\`: green check for a successful ending; \`failure\`: red X for a failed ending.
- \`neutral\`: gray check for an informational ending; \`generic\`: light slate rectangle for a plain card.
- Set \`scene.data.visualPreset\` in \`scene.add\` or \`set.visualPreset\` in \`scene.update\`. A new Scene can carry \`scene.style\` metadata, but the canvas ignores it and \`scene.update\` cannot set it.
- Example (use a fresh operation ID and the actual Scene ID): \`{"op":"scene.update","operationId":"50000000-0000-4000-8000-000000000011","sceneId":"20000000-0000-4000-8000-000000000003","set":{"visualPreset":"success"}}\`
`;

export const CHANGE_RETURN_GUIDANCE =
  'Name each file <something>.cynario-change, for example add-escalation-scene.cynario-change. Or return JSON to paste into Cynario: one change object, or one JSON code fence per object for several changes.';

export const UNCHANGED_SCENE_GUIDANCE =
  'Only include a `scene.update` for a Scene you actually change, and set only the fields whose values change. Omit Scenes you do not change and never resend unchanged values.';

export function scenarioChangeInstructionsMarkdown(): string {
  return `# Continue with a Scenario change set\n\nThese instructions are authoritative for \`${SCENARIO_CHANGE_FORMAT}\`. Use them only after the creator supplies a continuation target copied from Cynario after the baseline was imported and saved.\n\n## Return one or many change-set files\n\n${CHANGE_RETURN_GUIDANCE} Use UTF-8 for files. Each file contains exactly one JSON object matching \`contract/cynario-scenario-change-v1.schema.json\`; do not wrap several change sets in an array, use Markdown fences, or add prose inside a file.\n\n- Copy \`scenarioId\`, \`schemaVersion\`, and \`baseFingerprint\` exactly from the latest continuation target. Never reuse the root Scenario ID from the original external \`.cynario\` file: Cynario assigns the saved baseline a new local ID.\n- Use \`format: "${SCENARIO_CHANGE_FORMAT}"\`. The only supported operations are \`${SUPPORTED_SCENARIO_CHANGE_OPERATIONS.join('`, `')}\`. Reject the request rather than inventing another operation.\n- Give every \`changeId\`, \`batchId\`, \`operationId\`, and newly introduced Scene, Output, or Path ID a fresh UUIDv4.\n- One file uses \`sequence: 1\` and \`dependsOn: []\`. Several files share one \`batchId\` and the same starting target; assign increasing sequences and list every earlier \`changeId\` whose introduced IDs a later file references.\n- Every file in one batch uses the same starting \`baseFingerprint\`. Do not predict or chain intermediate fingerprints.\n- \`scene.add\` supplies one complete new canonical Scene. \`scene.update\` changes only the allowed \`set\` fields and cannot replace IDs or \`outputs[]\`. It may set \`perspectiveContext\`, \`presenterNotes\`, or \`aiGuidance\`; use JSON \`null\` for one of those three fields only when the creator explicitly asks to clear it. \`output.add\` adds one new Output to a named Scene. \`path.connect\` connects one currently unconnected Output to a target Scene.\n- ${UNCHANGED_SCENE_GUIDANCE}\n- Do not delete structural entities, rename IDs, rewire an existing Path, replace complete arrays, include inverse operations, or add unknown fields. Scenario support documents and the runtime-sharing default are included for comprehension but remain read-only in this format.\n- Keep the final combined graph schema-valid, reachable from the start Scene, and with at least one reachable ending.\n\n${builderCanvasAppearance}\nThe included change-set example demonstrates all four operations, but its target and entity coordinates are illustrative. Replace them with the latest continuation target and IDs from the actual saved Scenario.\n\nCynario parses and orders all selected files, rechecks the exact fingerprint, applies them to a clone, validates the complete result, and asks the creator to confirm before one atomic save. A stale or invalid batch changes nothing.\n`;
}
