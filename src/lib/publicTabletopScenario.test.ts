import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import candidate from './publicTabletopScenario.json';
import { canonicalJson, jsonValue } from './canonicalJson';
import { validateScenario } from './validateScenario';
import { exportScenario, getScenario, inspectImport } from './storage';
import {
  canRun,
  EXAMPLES_SOURCE,
  getDefaultSources,
  getExamplesCatalog,
  OFFICIAL_SOURCE_ENABLED,
  resolveContent,
} from './marketplace';
import { inspectMarketplaceEntryScenario } from './marketplaceInspection';
import { performMarketplaceAction } from '@/components/marketplace/actions.client';
import { getScenarioOrigin } from './scenarioOrigin';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import { buildContext, gateOutput } from './runtime/playerRuntime';
import { recordChoice, startSession, validatePlayLogAgainstScenario } from './runtime/playLog';
import { summarizeRuntimeResult } from './runtime/resultSummary';
import { projectScorm12Completion } from './learning/scorm12/projection';
import { outcomePresentation } from './outcomePresentation';
import { resolveTextBindings } from './markup/parser';
import { parseDeck } from './slides/parseDeck';
import { renderDeckSurfaceHtml } from './slides/renderDeck';

const PUBLIC_ID = 'e5a90f62-1e8c-4ead-9cf8-943c1bd64807';
const scenario = candidate as unknown as Scenario;
const documents = scenario.facilitation!.supportDocuments!;
const DEPTH_SETUP_ID = 'a66d6644-4770-4ca2-a272-e0a2c82ef980';
const SETUP_DOCUMENT_ID = '37f5b0e0-5b6b-4b35-9dc5-581f32c24f86';
const REUSE_DOCUMENT_ID = 'e0f12ce1-6c61-4b53-893d-9a17c2f9ef69';
const ADVISORY_DOCUMENT_ID = '4d848d04-9bd1-4c84-a1c1-c96d0c725f47';
const EDITORIAL_DECISIONS = ['support_request', 'record_decision'];
// Zero-based horizontal surfaces; all other raw chunks remain fingerprinted.
const EDITORIAL_SURFACES: Record<string, readonly number[]> = {
  external_pressure: [2],
  communications_update: [1],
  hotwash: [1, 3],
  result_profile: [3],
};
const TIME_MARKERS = [
  { id: 'normal_operations', context: 'Exercise briefing', time: 'Friday late afternoon' },
  { id: 'briefing', context: 'Signal Desk', time: 'Friday 17:42, T0' },
  { id: 'scope_evidence', context: 'Fictional timeline', time: 'T+35 minutes' },
] as const;

// Fingerprints include the punctuation update, derived from the prior reviewed fixture.
// Remove only the three approved wrappers, never timestamp text or other markup.
// This keeps the reviewed pre-decoration content fingerprint meaningful.
const undecoratedScenario: Scenario = {
  ...scenario,
  nodes: scenario.nodes.map((node) => {
    const marker = TIME_MARKERS.find((entry) => entry.id === node.id);
    return marker
      ? {
          ...node,
          data: {
            ...node.data,
            content: node.data.content.replace(
              `<strong class="briefing-time">${marker.time}</strong>`,
              marker.time
            ),
          },
        }
      : node;
  }),
};
const AMENDED_DECKS = ['recovery_update', 'hotwash', 'result_profile'];
// Owner-approved ending amendment only. All other node fields stay fingerprinted.
const AMENDED_NODE_FIELDS: Record<string, readonly string[]> = {
  normal_operations: ['title'],
  recovery_update: ['content', 'presenterNotes'],
  hotwash: ['content', 'title', 'presenterNotes', 'perspectiveContext'],
  result_profile: ['content', 'title', 'presenterNotes', 'perspectiveContext'],
  ending: ['content', 'title', 'presenterNotes', 'perspectiveContext', 'outcome'],
};
const HANDOFF_STATUS = {
  id: 'exercise_handoff',
  name: 'Exercise complete: response handoff',
  semanticType: 'neutral',
} as const;
const HANDOFF_OUTCOME = {
  type: 'neutral',
  statusId: 'exercise_handoff',
  feedback:
    'Use the outcome briefings to review the response posture and carry agreed actions into approved records. This does not certify incident resolution, recovery readiness, or completed notifications.',
} as const;
const DEBRIEF_HEADINGS = [
  'Reconstruct the response timeline',
  'Examine one decision and its tradeoff',
  'Which handoffs took work later?',
  'Decide what to retain and what to change',
  'Assign one improvement action',
];
const DEPTH_SCENES = [
  {
    id: 'supporting_evidence',
    title: 'Examine the investigation record',
    source: 'detection_evidence',
    enter: 'detection_detail',
    skip: 'detection_core',
    gate: 'depth_support',
    skipGate: 'depth_core',
  },
  {
    id: 'scope_detail',
    title: 'Work through the scope statement',
    source: 'scope_evidence',
    enter: 'scope_detail',
    skip: 'scope_core',
    gate: 'depth_support',
    skipGate: 'depth_core',
  },
  {
    id: 'handoff_reflection',
    title: 'In your environment: response handoff',
    source: 'response_handoff',
    enter: 'handoff_full',
    skip: 'handoff_checkpoint',
    gate: 'depth_full',
    skipGate: 'depth_not_full',
  },
  {
    id: 'recovery_rehearsal',
    title: 'Rehearse the restoration handoff',
    source: 'recovery_requirements',
    enter: 'recovery_rehearse',
    skip: 'recovery_direct',
    gate: 'depth_full',
    skipGate: 'depth_not_full',
  },
] as const;

function digest(value: unknown): string {
  return createHash('sha256')
    .update(canonicalJson(jsonValue(value)))
    .digest('hex');
}

// Capture every complete block in source order, including both an outer block
// and its nested blocks. A non-greedy regex would truncate an outer block at the
// first nested endif and lose the remaining branch prose from the fingerprint.
function completeConditionalBlocks(content: string): string[] {
  const starts: number[] = [];
  const blocks: { start: number; source: string }[] = [];
  for (const token of content.matchAll(/{%[\s\S]*?%}/g)) {
    const tag = token[0].slice(2, -2).trim();
    if (/^if\b/.test(tag)) starts.push(token.index!);
    else if (tag === 'endif') {
      const start = starts.pop();
      if (start === undefined) throw new Error('Unmatched conditional end in editorial scope.');
      blocks.push({ start, source: content.slice(start, token.index! + token[0].length) });
    }
  }
  if (starts.length > 0) throw new Error('Unclosed conditional in editorial scope.');
  return blocks.sort((a, b) => a.start - b.start).map((block) => block.source);
}

// These hash-only masks cover the six approved editorial Scenes and two sections
// of one support document. Headings, conditional tokens and ALL complete branch
// blocks stay fingerprinted even inside the selected content. Native deck shape
// is checked on the unmasked source below, never on these synthetic hash strings.
function editorialAnchors(content: string): string {
  return JSON.stringify({
    headings: content.match(/^# .+$/gm) ?? [],
    conditions: content.match(/{%[\s\S]*?%}/g) ?? [],
    blocks: completeConditionalBlocks(content),
  });
}

function maskEditorialAmendment(original: Scenario): Scenario {
  return {
    ...original,
    nodes: original.nodes.map((node) => {
      const decision = EDITORIAL_DECISIONS.includes(node.id);
      const surfaces = EDITORIAL_SURFACES[node.id];
      if (!decision && !surfaces) return node;
      // The frontmatter occupies chunks 0–3. Each authored horizontal body is
      // chunk 4 + 2*h; captured separators and all unselected bytes are retained.
      const content = decision
        ? editorialAnchors(node.data.content)
        : node.data.content
            .split(/(^---$)/m)
            .map((chunk, index) =>
              surfaces.includes((index - 4) / 2) ? editorialAnchors(chunk) : chunk
            )
            .join('');
      return {
        ...node,
        data: { ...node.data, content, presenterNotes: '[editorial presenter notes]' },
      };
    }),
    facilitation: {
      ...original.facilitation!,
      supportDocuments: original.facilitation!.supportDocuments!.map((doc) =>
        doc.id === ADVISORY_DOCUMENT_ID
          ? {
              ...doc,
              content: doc.content!.replace(
                /(EXTERNAL RESPONSE\n)[\s\S]*?(\n\nEVIDENCE AND DECISIONS\n)[\s\S]*?(\n\nPROCEDURE ASSUMPTIONS\n)/,
                '$1[editorial external response]$2[editorial evidence and decisions]$3'
              ),
            }
          : doc
      ),
    },
  };
}

// Only the semantic callout labels are excluded; unselected incident wording
// and conditional tokens remain ordered inside the note-separated H/V surfaces.
function incidentText(content: string): string {
  return content
    .replace(
      /<aside class="briefing-callout briefing-accent--(?:blue|violet|amber)"><strong>(?:Evidence|Uncertainty|Constraint|Handoff)<\/strong>/g,
      ''
    )
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function playToHandoff(selections: Record<string, string>) {
  let session = startSession(scenario, { seed: 42 });
  for (let step = 0; step < 64; step += 1) {
    const node = scenario.nodes.find((candidate) => candidate.id === session.nodeId)!;
    const outputs = getNodeOutputs(node);
    if (outputs.length === 0) break;
    const ctx = buildContext(scenario, session.state);
    const available = outputs.filter((output) => {
      const gate = gateOutput(scenario, node.id, output, session.state, ctx);
      return gate.visible && gate.enabled;
    });
    const requested = selections[node.id];
    const selected = requested ? available.find((output) => output.id === requested) : available[0];
    expect(selected, `${node.id}: ${requested ?? 'first available output'}`).toBeDefined();
    session = recordChoice(scenario, session, selected!);
  }
  expect(session.nodeId).toBe('ending');
  expect(validatePlayLogAgainstScenario(scenario, session.log)).toBe(true);
  return session;
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('public tabletop edition', () => {
  it('validates native schema3 and retains the reviewed public content', () => {
    expect(validateScenario(scenario)).toMatchObject({ ok: true });
    expect(scenario.id).toBe(PUBLIC_ID);
    expect(scenario.nodes).toHaveLength(38);
    expect(scenario.edges).toHaveLength(70);
    expect(scenario.variables).toHaveLength(19);
    expect(scenario.computed).toHaveLength(41);
    const baseline = maskEditorialAmendment(undecoratedScenario);
    const behavior = Object.fromEntries(
      ['version', 'startNodeId', 'nodes', 'edges', 'variables', 'computed', 'settings'].map(
        (key) => [key, baseline[key as keyof Scenario]]
      )
    );
    expect(
      createHash('sha256')
        .update(canonicalJson(jsonValue(behavior)))
        .digest('hex')
    ).toBe('f4abeccb007f43a73a4170a32fd49eee039438e9ef90910d78f9c1156df50c8d');
    for (const node of scenario.nodes.filter((entry) => entry.data.sceneMode === 'slides')) {
      expect(parseDeck(node.data.content).slides.length).toBeGreaterThan(0);
      expect(node.data.content).toContain('<!-- notes:');
      expect(getNodeOutputs(node).length).toBeGreaterThan(0);
    }
  });

  it('preserves the earlier contract outside the explicit title, debrief, status and scoped editorial exceptions', () => {
    // The initial scoped fingerprints were captured before editorial edits.
    // Complete-branch expectations were then derived from the reconstructed,
    // SHA-verified f1730197… baseline, never from the revised candidate.
    const baseline = maskEditorialAmendment(scenario);
    const preserved = {
      ...baseline,
      meta: { ...baseline.meta, title: undefined },
      statuses: undefined,
      nodes: baseline.nodes.map((node) => {
        const excluded = new Set(AMENDED_NODE_FIELDS[node.id] ?? []);
        if (node.data.sceneMode === 'slides' || [DEPTH_SETUP_ID, 'summary'].includes(node.id)) {
          excluded.add('content');
        }
        return {
          ...node,
          data: {
            ...Object.fromEntries(Object.entries(node.data).filter(([key]) => !excluded.has(key))),
            outputs: node.data.outputs?.map((output) => ({
              ...output,
              label:
                (node.id === 'recovery_update' && output.id === 'recovery_next') ||
                (node.id === 'hotwash' && output.id === 'hotwash_next')
                  ? undefined
                  : output.label,
            })),
          },
        };
      }),
      facilitation: {
        ...baseline.facilitation,
        supportDocuments: baseline.facilitation!.supportDocuments!.map((doc) => ({
          ...doc,
          content:
            doc.id === SETUP_DOCUMENT_ID
              ? undefined
              : doc.id === REUSE_DOCUMENT_ID
                ? doc.content?.replaceAll('Technical IR Tabletop', 'Friday at the Institution')
                : doc.content,
        })),
      },
    };
    expect(digest(preserved)).toBe(
      '0b42bc6a6d081efec8ff745dcfa59e3454eb5df7b984f0c27a23039836437513'
    );
  });

  it('preserves earlier reveal content outside the exact editorial surfaces and three amended decks', () => {
    const reveals = maskEditorialAmendment(scenario)
      .nodes.filter((node) => node.data.sceneMode === 'slides' && !AMENDED_DECKS.includes(node.id))
      .map((node) => {
        const deck = parseDeck(node.data.content);
        return {
          id: node.id,
          head: deck.head,
          slides: deck.slides.map((slide) =>
            slide.stack.map((surface) => ({
              content: incidentText(surface.content),
              note: surface.note,
            }))
          ),
        };
      });
    expect(digest(reveals)).toBe(
      'ad167c1cef35f92e2124a1a558b48dc553b9f6e5dd2ab15713f070bac6fb551e'
    );
  });

  it('preserves all unselected bytes and state outside six editorial Scenes and two advisory sections', () => {
    // Derived from the reconstructed, SHA-verified f1730197… pre-edit baseline.
    // Unlike the older masks, this one includes all previously amended decks,
    // current metadata, all outputs, and every unselected support-document byte.
    expect(digest(maskEditorialAmendment(scenario))).toBe(
      'b4552620abbeed6aa15f6f5026d782d1094a7b46554af72eb16bc68d6fbbb741'
    );
    expect(
      digest(
        Object.fromEntries(
          [
            'id',
            'version',
            'startNodeId',
            'statuses',
            'meta',
            'variables',
            'computed',
            'edges',
            'settings',
          ].map((key) => [key, scenario[key as keyof Scenario]])
        )
      )
    ).toBe('e1d29533bcf99ce5ca6d7b62ff16b6d6ee7e89866e6c7de3549f5841dd222d0a');
    expect([...EDITORIAL_DECISIONS, ...Object.keys(EDITORIAL_SURFACES)]).toHaveLength(6);
    for (const [id, shape] of [
      ['external_pressure', [1, 1, 1]],
      ['communications_update', [1, 1]],
      ['hotwash', [1, 1, 1, 1, 1]],
      ['result_profile', [1, 1, 1, 1, 1]],
    ] as const) {
      const deck = parseDeck(scenario.nodes.find((node) => node.id === id)!.data.content);
      expect(deck.head).toEqual({ theme: 'briefing-v1' });
      expect(deck.slides.map((slide) => slide.stack.length)).toEqual(shape);
      for (const horizontal of EDITORIAL_SURFACES[id]) {
        expect(deck.slides[horizontal].stack[0].note).toBeTruthy();
      }
    }
  });

  it('detects non-profile conditional prose mutations without changing conditional tokens', () => {
    const preserved = digest(maskEditorialAmendment(scenario));
    expect(preserved).toBe('b4552620abbeed6aa15f6f5026d782d1094a7b46554af72eb16bc68d6fbbb741');
    for (const [id, text] of [
      [
        'communications_update',
        'Flag the access-count and containment claims that a technical reviewer must check.',
      ],
      [
        'communications_update',
        'Deferred support requests now need to be assembled alongside approval questions.',
      ],
      ['hotwash', 'Give another participant space to explain a different interpretation.'],
      ['hotwash', 'Write a lesson in your own approved notes.'],
      [
        'result_profile',
        'Coordinated requests gave support providers an internal contact and defined evidence questions.',
      ],
      [
        'result_profile',
        'Existing messages left the next responder with chronology and reasoning to reconstruct.',
      ],
    ] as const) {
      const original = scenario.nodes.find((node) => node.id === id)!;
      expect(original.data.content).toContain(text);
      expect(original.data.content.indexOf(text)).toBe(original.data.content.lastIndexOf(text));
      const content = original.data.content.replace(text, `${text} [Guard mutation]`);
      expect(content.match(/{%[\s\S]*?%}/g)).toEqual(original.data.content.match(/{%[\s\S]*?%}/g));
      const mutated: Scenario = {
        ...scenario,
        nodes: scenario.nodes.map((node) =>
          node.id === id ? { ...node, data: { ...node.data, content } } : node
        ),
      };
      expect(digest(maskEditorialAmendment(mutated)), `${id}: ${text}`).not.toBe(preserved);
    }
  });

  it('fingerprints nested conditional blocks through their final endif and both alternatives', () => {
    const inner = [
      '{% if lens_technical %}',
      '<p>Technical branch.</p>',
      '{% else %}',
      '<p>Other lens branch.</p>',
      '{% endif %}',
    ].join('\n');
    const outer = [
      '{% if support_requested %}',
      '<p>Outer start.</p>',
      inner,
      '<p>Outer continuation.</p>',
      '{% else %}',
      '<p>Deferred branch.</p>',
      '{% endif %}',
    ].join('\n');
    expect(completeConditionalBlocks(outer)).toEqual([outer, inner]);
    for (const text of [
      'Technical branch.',
      'Other lens branch.',
      'Outer continuation.',
      'Deferred branch.',
    ]) {
      const changed = outer.replace(text, `${text} [Guard mutation]`);
      expect(changed.match(/{%[\s\S]*?%}/g)).toEqual(outer.match(/{%[\s\S]*?%}/g));
      expect(digest(editorialAnchors(changed))).not.toBe(digest(editorialAnchors(outer)));
    }
    expect(() => completeConditionalBlocks('{% endif %}')).toThrow('Unmatched conditional end');
    expect(() => completeConditionalBlocks('{% if support_requested %}')).toThrow(
      'Unclosed conditional'
    );
  });

  it('coordinates counsel early without assuming insurance, engagement, privilege or completed preservation', () => {
    const support = scenario.nodes.find((node) => node.id === 'support_request')!.data.content;
    const record = scenario.nodes.find((node) => node.id === 'record_decision')!.data.content;
    const advisory = documents.find((doc) => doc.id === ADVISORY_DOCUMENT_ID)!.content!;
    expect(support).toContain(
      'coordinate legal/privacy review early through internal or retained counsel'
    );
    expect(support).toContain('Do not wait for an insurer response to begin that coordination');
    expect(support).toContain('Where applicable, contact the insurer or broker');
    expect(support).toContain('check access to policy-approved breach counsel');
    expect(support).toContain('Confirm engagement scope, coverage and required approvals');
    expect(support).toContain('does not replace the Institution’s own counsel and decision owners');
    expect(support).toContain(
      'A request does not confirm availability, an accepted engagement, insurance coverage, consent or legal privilege'
    );
    expect(record).toContain('Keep event time separate from when the team learned about it');
    expect(record).toContain('Mark requested actions separately from completed work');
    expect(record).toContain('a decision entry does not prove preservation is complete');
    expect(record).toContain('Keep the original entry and add sourced corrections');
    expect(record).toContain(
      'A possible later claim is not established liability or a realized cost'
    );
    expect(record).toContain(
      'The app records button choices, not an incident log or the room’s spoken rationale'
    );
    expect(advisory).toContain('Where insurance is applicable');
    expect(advisory).toContain('whether the policy provides access to approved breach counsel');
    expect(advisory).toContain('Counsel involvement does not automatically establish privilege');
    expect(advisory).toContain('do not turn a weaker choice into an automatic legal outcome');
  });

  it('renders the three communications decisions as one semantic comparison across support and lens branches', () => {
    for (const lens of ['lens_technical', 'lens_executive', 'lens_hybrid']) {
      for (const support of ['support_now', 'support_defer']) {
        const session = playToHandoff({ start_config: lens, support_request: support });
        const ctx = buildContext(scenario, session.state);
        const source = resolveTextBindings(
          'legacy',
          scenario.nodes.find((node) => node.id === 'communications_update')!.data.content,
          ctx
        );
        expect(source).not.toContain('{%');
        expect(source.includes('The coordinated support request can carry')).toBe(
          support === 'support_now'
        );
        expect(source.includes('Deferred support requests now need to be assembled')).toBe(
          support === 'support_defer'
        );
        const deck = parseDeck(source);
        for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
          const doc = new DOMParser().parseFromString(
            renderDeckSurfaceHtml(
              deck,
              { horizontal: 1, vertical: 0 },
              {
                surfacePolicy,
                contentInteractionLocked: surfacePolicy === 'facilitated',
              }
            ),
            'text/html'
          );
          const content = doc.querySelector('[data-slide-content]')!;
          const table = content.querySelector('table')!;
          expect(content.querySelector('h1')?.textContent).toBe('Prepare the approval request');
          expect(content.querySelectorAll('table')).toHaveLength(1);
          expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
            'Communication or assessment',
            'Evidence and accountable review',
          ]);
          const rows = [...table.querySelectorAll('tbody tr')];
          expect(rows.map((row) => row.querySelector('th')?.textContent)).toEqual([
            'Customer-service wording',
            'Media response',
            'Notification or contractual assessment',
          ]);
          for (const row of rows) {
            expect([...row.children].map((cell) => cell.tagName)).toEqual(['TH', 'TD']);
            expect(row.querySelector('td')?.textContent).toMatch(/approver|decision owner/);
          }
          expect(table.textContent).toContain('which duties and timing apply');
          expect(table.closest('.notes')).toBeNull();
          expect(table.attributes).toHaveLength(0);
          const paragraphs = [...content.querySelectorAll(':scope > p')]
            .map((p) => p.textContent)
            .join(' ');
          expect(paragraphs).toContain('Keep facts consistent across audiences');
          expect(paragraphs).toContain('final scope is not an automatic prerequisite');
          expect(paragraphs).toContain('Preserve the draft, evidence basis and approval history');
          expect(content.querySelector('aside.notes')).toBeNull();
          expect(deck.slides[1].stack[0].note).toContain('Preserve what changed and why');
          expect(content.hasAttribute('inert')).toBe(surfacePolicy === 'facilitated');
          expect(doc.querySelector('[data-slide-scroll]')?.hasAttribute('inert')).toBe(false);
          expect(doc.querySelectorAll('.slides section')).toHaveLength(1);
          expect(
            content.querySelector('script, style, iframe, input, form, [style], [onclick]')
          ).toBeNull();
        }
      }
    }
  });

  it('carries group-visible preservation and possible-claims questions into the existing debrief and neutral handoff', () => {
    for (const deferred of [false, true]) {
      const session = playToHandoff({
        support_request: deferred ? 'support_defer' : 'support_now',
        record_decision: deferred ? 'record_messages' : 'record_create',
        communications_decision: deferred ? 'comms_certain' : 'comms_bounded',
      });
      const ctx = buildContext(scenario, session.state);
      for (const [id, horizontal, visibleText] of [
        ['external_pressure', 2, 'which notification or contractual duties may apply'],
        ['hotwash', 1, 'possible later claims or costs that remain unestablished'],
        ['hotwash', 3, 'evidence retention, counsel access or notification/contractual review'],
        [
          'result_profile',
          3,
          'Possible later claims remain unresolved exposure, not established liability or realized cost',
        ],
      ] as const) {
        const node = scenario.nodes.find((node) => node.id === id)!;
        const deck = parseDeck(resolveTextBindings('legacy', node.data.content, ctx));
        expect(deck.slides[horizontal].stack[0].content).not.toContain('{%');
        const doc = new DOMParser().parseFromString(
          renderDeckSurfaceHtml(
            deck,
            { horizontal, vertical: 0 },
            {
              surfacePolicy: 'facilitated',
              contentInteractionLocked: true,
            }
          ),
          'text/html'
        );
        const content = doc.querySelector('[data-slide-content]')!;
        expect(content.querySelector('aside.notes')).toBeNull();
        expect(deck.slides[horizontal].stack[0].note).toBeTruthy();
        expect(content.textContent).toContain(visibleText);
        if (id === 'hotwash' && horizontal === 1) {
          expect(content.textContent).toContain(
            'compare the intended result with the consequence actually presented'
          );
        }
        if (id === 'result_profile') {
          expect(content.textContent).toContain(
            deferred
              ? 'Deferred requests accumulated'
              : 'Coordinated requests gave support providers an internal contact'
          );
          expect(content.textContent).toContain(
            deferred
              ? 'Existing messages left the next responder'
              : 'A structured decision entry helped the next responder'
          );
          expect(content.textContent).toContain(
            'no legal determination, compliance score or universal deadline'
          );
        }
      }
      const result = summarizeRuntimeResult(scenario, session.state, session.nodeId);
      expect(result.terminalOutcome).toEqual(HANDOFF_OUTCOME);
      expect(result.finalScore).toBeNull();
    }
  });

  it('keeps all public authored markup, including notes and references, inside the supported surface manifest', () => {
    const tags = new Set(
      'h1 h2 h3 h4 h5 h6 p div span strong em b i u s mark blockquote ul ol li dl dt dd table thead tbody tfoot tr th td pre code br hr aside small sub sup'.split(
        ' '
      )
    );
    const classes: Record<string, readonly string[]> = {
      aside: [
        'briefing-callout',
        'briefing-accent--amber',
        'briefing-accent--blue',
        'briefing-accent--violet',
      ],
      div: [
        'briefing-entity',
        'briefing-flow',
        'briefing-flow-hub',
        'briefing-flow-inputs',
        'briefing-flow-outputs',
        'briefing-relationship',
        'briefing-scene',
        'briefing-accent--blue',
      ],
      dl: ['briefing-facts', 'briefing-accent--blue', 'briefing-accent--violet'],
      ol: ['briefing-timeline', 'briefing-accent--blue', 'briefing-accent--violet'],
      p: ['briefing-caption', 'briefing-kicker', 'briefing-lead', 'briefing-link'],
      strong: ['briefing-time'],
    };
    const authored = [
      ...scenario.nodes.flatMap((node) => [
        node.data.content,
        node.data.presenterNotes ?? '',
        ...(node.data.sceneMode === 'slides'
          ? parseDeck(node.data.content).slides.flatMap((slide) =>
              slide.stack.map((surface) => surface.note ?? '')
            )
          : []),
      ]),
      ...documents.map((doc) => doc.content ?? ''),
    ];
    for (const source of authored) {
      const doc = new DOMParser().parseFromString(source, 'text/html');
      for (const element of doc.body.querySelectorAll('*')) {
        const tag = element.tagName.toLowerCase();
        expect(tags.has(tag), element.outerHTML).toBe(true);
        for (const attribute of element.attributes) expect(attribute.name).toBe('class');
        for (const name of element.classList) expect(classes[tag] ?? []).toContain(name);
      }
      expect(doc.head.children).toHaveLength(0);
    }
  });

  it('renames the reusable template and declares only the approved neutral handoff status', () => {
    expect(scenario.meta.title).toBe('Technical IR Tabletop');
    expect(scenario.nodes.find((node) => node.id === 'normal_operations')?.data.title).toBe(
      'Friday handoff at the Institution'
    );
    expect(scenario.nodes.find((node) => node.id === 'hotwash')?.data.title).toBe(
      'Post-mortem and lessons learned'
    );
    expect(scenario.nodes.find((node) => node.id === 'result_profile')?.data.title).toBe(
      'Operational response profile'
    );
    const ending = scenario.nodes.find((node) => node.id === 'ending')!;
    expect(ending.data.title).toBe(HANDOFF_STATUS.name);
    expect(ending.data.outcome).toEqual(HANDOFF_OUTCOME);
    expect(scenario.statuses).toEqual([HANDOFF_STATUS]);
    expect(scenario.outcomeRules).toBeUndefined();
    expect(
      scenario.nodes.filter((node) => getNodeOutputs(node).length === 0).map((node) => node.id)
    ).toEqual(['ending']);
    const reuse = documents.find((doc) => doc.id === REUSE_DOCUMENT_ID)!.content!;
    expect(reuse.match(/Technical IR Tabletop/g)).toHaveLength(2);
    expect(reuse).not.toContain('Friday at the Institution');
    expect(
      scenario.nodes.find((node) => node.id === 'recovery_update')?.data.outputs?.[0]
    ).toMatchObject({ id: 'recovery_next', label: 'Begin the post-mortem' });
    expect(scenario.nodes.find((node) => node.id === 'hotwash')?.data.outputs?.[0]).toMatchObject({
      id: 'hotwash_next',
      label: 'Review the operational response profile',
    });
  });

  it('adds exactly two common post-mortem surfaces and keeps existing state-dependent reflections at their approved positions', () => {
    const debrief = parseDeck(scenario.nodes.find((node) => node.id === 'hotwash')!.data.content);
    expect(debrief.slides.map((slide) => slide.stack.length)).toEqual([1, 1, 1, 1, 1]);
    expect(debrief.slides.map((slide) => /^# (.+)$/m.exec(slide.stack[0].content)?.[1])).toEqual(
      DEBRIEF_HEADINGS
    );
    const predicates = (content: string) =>
      [...content.matchAll(/{% if ([A-Za-z0-9_]+) %}/g)].map((match) => match[1]);
    expect(predicates(debrief.slides[0].stack[0].content)).toEqual([
      'initial_declared',
      'initial_investigation',
      'initial_operations',
      'declared_later',
      'posture_not_declared',
      'record_structured',
    ]);
    expect(predicates(debrief.slides[2].stack[0].content)).toEqual([
      'chose_protected',
      'channel_verified',
      'fraud_joint_review',
    ]);
    expect(predicates(debrief.slides[4].stack[0].content)).toEqual([
      'env_check_ready',
      'depth_full',
      'handoff_ready',
      'context_group',
    ]);
    for (const position of [1, 3]) {
      expect(predicates(debrief.slides[position].stack[0].content)).toEqual(['context_group']);
      expect(debrief.slides[position].stack[0].note).toBeTruthy();
    }
    for (const [id, shape] of [
      ['recovery_update', [1, 1]],
      ['result_profile', [1, 1, 1, 1, 1]],
    ] as const) {
      expect(
        parseDeck(scenario.nodes.find((node) => node.id === id)!.data.content).slides.map(
          (slide) => slide.stack.length
        )
      ).toEqual(shape);
    }
    for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
      for (let horizontal = 0; horizontal < 5; horizontal += 1) {
        const doc = new DOMParser().parseFromString(
          renderDeckSurfaceHtml(
            debrief,
            { horizontal, vertical: 0 },
            {
              surfacePolicy,
              contentInteractionLocked: surfacePolicy === 'facilitated',
            }
          ),
          'text/html'
        );
        const content = doc.querySelector('[data-slide-content]')!;
        expect(content.querySelector('h1')?.textContent).toBe(DEBRIEF_HEADINGS[horizontal]);
        expect(
          content.querySelector('script, style, iframe, input, form, [style], [onclick]')
        ).toBeNull();
        expect(content.hasAttribute('inert')).toBe(surfacePolicy === 'facilitated');
        expect(doc.querySelectorAll('.slides section')).toHaveLength(1);
      }
    }
    const action = debrief.slides[4].stack[0].content;
    for (const label of ['Owner role', 'Next step', 'Completion evidence', 'Review trigger']) {
      expect(action).toContain(`<dt>${label}</dt>`);
    }
    expect(action).toContain('your own approved records');
    expect(action).toContain('the app has not recorded the discussion or verified readiness');
  });

  it('names the four actual depth-selected Scenes and retains their exact gates and historical values', () => {
    const setup = scenario.nodes.find((node) => node.id === DEPTH_SETUP_ID)!.data.content;
    const summary = scenario.nodes.find((node) => node.id === 'summary')!.data.content;
    const reference = documents.find((doc) => doc.id === SETUP_DOCUMENT_ID)!.content!;
    for (const scene of DEPTH_SCENES) {
      expect(scenario.nodes.find((node) => node.id === scene.id)?.data.title).toBe(scene.title);
      for (const content of [setup, summary, reference]) expect(content).toContain(scene.title);
      expect(
        scenario.edges.find(
          (edge) => edge.source === scene.source && edge.sourceHandle === scene.enter
        )
      ).toMatchObject({
        target: scene.id,
        data: { logic: { visibility: { condition: { var: scene.gate }, gate: 'show' } } },
      });
      expect(
        scenario.edges.find(
          (edge) => edge.source === scene.source && edge.sourceHandle === scene.skip
        )
      ).toMatchObject({
        data: { logic: { visibility: { condition: { var: scene.skipGate }, gate: 'show' } } },
      });
    }
    expect(scenario.variables?.find((variable) => variable.id === 'session_depth')).toMatchObject({
      enumValues: ['core_60', 'deep_90', 'full_120'],
    });
    expect(setup).toContain('without the supporting evidence and scope examinations');
    for (const content of [setup, summary, reference]) {
      expect(content).toContain('Discussion pace affects duration');
      expect(content).not.toMatch(/\b(?:60|90|120)[ -]minute|\b(?:60|90|120)\s*(?:min|hours?)\b/i);
    }
    expect(reference).toContain('not optional branches available in every run');
  });

  it('ships explicit native reuse terms and public-safety boundaries, not an invented license field', () => {
    expect(scenario.meta.author).toBe('cybersader');
    expect(documents).toHaveLength(7);
    const reuse = documents.find((doc) => doc.id === 'e0f12ce1-6c61-4b53-893d-9a17c2f9ef69')!;
    expect(reuse.content).toContain('Creative Commons Attribution 4.0 International (CC BY 4.0)');
    expect(reuse.content).toContain('https://creativecommons.org/licenses/by/4.0/');
    expect(reuse.content).toContain('including for commercial use');
    expect(reuse.content).toContain('indicate changes');
    expect(reuse.content).toContain(
      'Hidden presentation content is not secret or access-controlled'
    );
    expect(scenario).not.toHaveProperty('license');
    expect(scenario.meta).not.toHaveProperty('license');
    const text = JSON.stringify(scenario);
    expect(text).not.toMatch(
      /\.private|notebooklm|sharepoint|onenote|file:\/\/|data:|<img\b|<iframe\b|<script\b|—/i
    );
    const urls = [...text.matchAll(/https?:\/\/[^\s"<>\\]+/g)].map((match) => match[0]);
    expect(new Set(urls)).toEqual(
      new Set([
        'https://creativecommons.org/licenses/by/4.0/',
        'https://github.com/cybersader',
        'https://github.com/cybersader/cynario',
      ])
    );
    expect(
      documents.find((doc) => doc.title === 'Run setup and decision meaning')?.content
    ).toContain('not measured durations or promised finishing times');
  });

  it('decorates only the three authored checkpoint phrases without adding precision or moving reveals', () => {
    const markers = scenario.nodes.flatMap((node) =>
      [...node.data.content.matchAll(/<strong class="briefing-time">([^<]+)<\/strong>/g)].map(
        (match) => ({ id: node.id, time: match[1] })
      )
    );
    expect(markers).toEqual(TIME_MARKERS.map(({ id, time }) => ({ id, time })));
    for (const marker of TIME_MARKERS) {
      const node = scenario.nodes.find((node) => node.id === marker.id)!;
      const original = undecoratedScenario.nodes.find((node) => node.id === marker.id)!;
      const before = parseDeck(original.data.content);
      const after = parseDeck(node.data.content);
      expect(after.head).toEqual(before.head);
      expect(after.slides.map((slide) => slide.stack.length)).toEqual(
        before.slides.map((slide) => slide.stack.length)
      );
      for (const [h, slide] of after.slides.entries()) {
        for (const [v, surface] of slide.stack.entries()) {
          expect(surface.note).toBe(before.slides[h].stack[v].note);
          expect(surface.content.includes('briefing-time')).toBe(h === 0 && v === 0);
        }
      }
    }
  });

  for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
    it(`${surfacePolicy}: preserves readable checkpoint text and marker markup through native sanitization`, () => {
      for (const marker of TIME_MARKERS) {
        const node = scenario.nodes.find((node) => node.id === marker.id)!;
        const doc = new DOMParser().parseFromString(
          renderDeckSurfaceHtml(
            parseDeck(node.data.content),
            { horizontal: 0, vertical: 0 },
            { surfacePolicy, contentInteractionLocked: surfacePolicy === 'facilitated' }
          ),
          'text/html'
        );
        const content = doc.querySelector('[data-slide-content]')!;
        const times = content.querySelectorAll('.briefing-kicker > strong.briefing-time');
        expect(times).toHaveLength(1);
        expect(times[0].textContent).toBe(marker.time);
        expect(times[0].parentElement?.textContent).toBe(`${marker.context}, ${marker.time}`);
        expect([...times[0].attributes].map((attribute) => attribute.name)).toEqual(['class']);
        expect(content.querySelector('svg, img, style, script, [style], [onclick]')).toBeNull();
        expect(content.hasAttribute('inert')).toBe(surfacePolicy === 'facilitated');
        expect(doc.querySelector('[data-slide-scroll]')?.hasAttribute('inert')).toBe(false);
        expect(doc.querySelectorAll('.slides section')).toHaveLength(1);
      }
    });
  }

  it('renders selective labeled callouts at their existing reveals with the supported preset', () => {
    const callouts = [
      {
        id: 'briefing',
        horizontal: 0,
        color: 'blue',
        label: 'Evidence',
        text: 'Monitoring reports a high-confidence unauthorized process on RelayVault.',
      },
      {
        id: 'briefing',
        horizontal: 0,
        color: 'amber',
        label: 'Uncertainty',
        text: 'The team has not yet established data access, persistence or other affected systems.',
      },
      {
        id: 'detection_evidence',
        horizontal: 0,
        color: 'amber',
        label: 'Uncertainty',
        text: 'The records do not yet supply a complete initial-access reconstruction.',
      },
      {
        id: 'response_handoff',
        horizontal: 0,
        color: 'violet',
        label: 'Handoff',
        text: 'Specialist attendance, final severity approval and completed preservation still need confirmation.',
      },
      {
        id: 'scope_evidence',
        horizontal: 1,
        color: 'amber',
        label: 'Uncertainty',
        text: 'The evidence supports successful access to this object set. It does not show that every document was exfiltrated, or establish a final customer-notification population.',
      },
      {
        id: 'external_pressure',
        horizontal: 1,
        color: 'amber',
        label: 'Uncertainty',
        text: 'The team must examine whether the sample corresponds to the access investigation and decide what can be said while scope remains open. The actor’s claim does not establish its full scope or access to internal communications.',
      },
      {
        id: 'recovery_requirements',
        horizontal: 0,
        color: 'amber',
        label: 'Constraint',
        text: 'No clean-build or restoration-test results have been presented. These are requirements for the recovery team.',
      },
    ];
    for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
      for (const expected of callouts) {
        const node = scenario.nodes.find((node) => node.id === expected.id)!;
        const doc = new DOMParser().parseFromString(
          renderDeckSurfaceHtml(
            parseDeck(node.data.content),
            { horizontal: expected.horizontal, vertical: 0 },
            { surfacePolicy, contentInteractionLocked: surfacePolicy === 'facilitated' }
          ),
          'text/html'
        );
        const content = doc.querySelector('[data-slide-content]')!;
        const callout = content.querySelector(
          `aside.briefing-callout.briefing-accent--${expected.color}`
        );
        expect(callout?.querySelector(':scope > strong')?.textContent).toBe(expected.label);
        expect(callout?.querySelector(':scope > p')?.textContent).toBe(expected.text);
        expect(callout?.closest('.notes')).toBeNull();
        expect(
          content.querySelector('img, svg, style, script, iframe, [style], [onclick]')
        ).toBeNull();
        expect(content.hasAttribute('inert')).toBe(surfacePolicy === 'facilitated');
        expect(doc.documentElement.dataset.cynarioTheme).toBe('briefing-v1');
        expect(doc.querySelectorAll('.slides section')).toHaveLength(1);
        expect(doc.querySelector('[data-slide-scroll]')?.getAttribute('tabindex')).toBe('0');
        expect(doc.querySelector('[data-slide-scroll]')?.hasAttribute('inert')).toBe(false);
      }
    }
  });

  it('keeps evidence marks, relationships and handoff chronology distinct from neutral narrative', () => {
    const surfaces = [
      {
        id: 'normal_operations',
        horizontal: 0,
        vertical: 0,
        selector: '.briefing-scene',
        text: null,
      },
      {
        id: 'normal_operations',
        horizontal: 2,
        vertical: 0,
        selector: '.briefing-flow.briefing-accent--blue',
        text: null,
      },
      {
        id: 'supporting_evidence',
        horizontal: 0,
        vertical: 0,
        selector: '.briefing-accent--blue mark',
        text: 'A completed access event',
      },
      {
        id: 'scope_evidence',
        horizontal: 1,
        vertical: 0,
        selector: '.briefing-accent--blue mark',
        text: '1,740 successful object reads',
      },
      {
        id: 'scope_detail',
        horizontal: 1,
        vertical: 0,
        selector: '.briefing-timeline.briefing-accent--blue',
        text: null,
      },
      {
        id: 'recovery_rehearsal',
        horizontal: 0,
        vertical: 1,
        selector: '.briefing-timeline.briefing-accent--violet',
        text: null,
      },
    ];
    for (const surface of surfaces) {
      const node = scenario.nodes.find((node) => node.id === surface.id)!;
      const doc = new DOMParser().parseFromString(
        renderDeckSurfaceHtml(parseDeck(node.data.content), {
          horizontal: surface.horizontal,
          vertical: surface.vertical,
        }),
        'text/html'
      );
      const element = doc.querySelector(`[data-slide-content] ${surface.selector}`);
      expect(element, `${surface.id}/${surface.horizontal}/${surface.vertical}`).not.toBeNull();
      if (surface.text) expect(element?.textContent).toBe(surface.text);
      if (surface.id === 'normal_operations' && surface.horizontal === 0) {
        expect(element?.className).toBe('briefing-scene');
        expect(doc.querySelector('[data-slide-content] .briefing-callout')).toBeNull();
      }
    }
    // Amber always labels uncertainty/constraints; no whole-Scene warning wash.
    // Most of the authored surfaces stay free of callouts.
    let surfaceCount = 0;
    let calloutSurfaces = 0;
    for (const node of scenario.nodes.filter((node) => node.data.sceneMode === 'slides')) {
      for (const slide of parseDeck(node.data.content).slides) {
        for (const surface of slide.stack) {
          surfaceCount += 1;
          if (surface.content.includes('briefing-callout')) calloutSurfaces += 1;
          for (const amber of surface.content.matchAll(/<[^>]*briefing-accent--amber[^>]*>/g)) {
            expect(amber[0]).toBe('<aside class="briefing-callout briefing-accent--amber">');
            expect(surface.content.slice(amber.index! + amber[0].length)).toMatch(
              /^<strong>(Uncertainty|Constraint)<\/strong>/
            );
          }
        }
      }
    }
    expect(calloutSurfaces).toBe(6);
    expect(calloutSurfaces).toBeLessThan(surfaceCount / 3);
  });

  it('roundtrips native text, hidden notes, support references and graph ordering', () => {
    const inspected = inspectImport(exportScenario(scenario), 'public-edition-roundtrip');
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;
    expect(inspected.scenario.nodes).toEqual(scenario.nodes);
    expect(inspected.scenario.edges).toEqual(scenario.edges);
    expect(inspected.scenario.facilitation).toEqual(scenario.facilitation);
    expect(inspected.scenario.statuses).toEqual(scenario.statuses);
    expect(inspected.scenario.meta.title).toBe('Technical IR Tabletop');
    expect(inspected.scenario.meta.author).toBe('cybersader');
  });

  it('finishes all 54 setup combinations with exactly the four depth-selected inclusions', () => {
    let completedRuns = 0;
    for (const lens of ['lens_technical', 'lens_executive', 'lens_hybrid']) {
      for (const profile of ['org_small', 'org_mid', 'org_large']) {
        for (const depth of ['depth_core', 'depth_deep', 'depth_full'] as const) {
          for (const context of ['context_group', 'context_individual']) {
            let session = startSession(scenario, { seed: 42 });
            const selections = [lens, profile, depth, context];
            for (let step = 0; step < 64; step += 1) {
              const node = scenario.nodes.find((entry) => entry.id === session.nodeId)!;
              const outputs = getNodeOutputs(node);
              if (outputs.length === 0) break;
              const ctx = buildContext(scenario, session.state);
              const available = outputs.filter((output) => {
                const gate = gateOutput(scenario, node.id, output, session.state, ctx);
                return gate.visible && gate.enabled;
              });
              const depthScene = DEPTH_SCENES.find((scene) => scene.source === node.id);
              if (depthScene) {
                const included =
                  depthScene.gate === 'depth_full'
                    ? depth === 'depth_full'
                    : depth !== 'depth_core';
                expect(available.map((output) => output.id)).toEqual([
                  included ? depthScene.enter : depthScene.skip,
                ]);
              }
              if (node.id === 'summary') {
                const summary = resolveTextBindings('legacy', node.data.content, ctx);
                const expectedDepth = {
                  depth_core: '**Depth:** Core incident spine. Skips',
                  depth_deep: '**Depth:** Evidence detail. Adds',
                  depth_full: '**Depth:** Full depth. Includes',
                }[depth]!;
                expect(summary).toContain(expectedDepth);
                expect(summary.match(/\*\*Depth:\*\*/g)).toHaveLength(1);
                expect(summary).toContain('Discussion pace affects duration');
                expect(summary).not.toContain('{%');
              }
              const selected =
                available.find((output) => output.id === selections[step]) ?? available[0];
              expect(selected, `${lens}/${profile}/${depth}/${context}: ${node.id}`).toBeDefined();
              session = recordChoice(scenario, session, selected);
            }
            expect(session.nodeId).toBe('ending');
            expect(
              validatePlayLogAgainstScenario(scenario, JSON.parse(JSON.stringify(session.log)))
            ).toBe(true);
            expect(session.log.steps.map((step) => step.nodeId)).toEqual(
              expect.arrayContaining([
                'scope_evidence',
                'containment_decision',
                'external_pressure',
                'recovery_decision',
                'hotwash',
                'result_profile',
                'ending',
              ])
            );
            for (const scene of DEPTH_SCENES) {
              const included =
                scene.gate === 'depth_full' ? depth === 'depth_full' : depth !== 'depth_core';
              expect(
                session.log.steps.filter((step) => step.nodeId === scene.id),
                `${lens}/${profile}/${depth}/${context}: ${scene.title}`
              ).toHaveLength(included ? 1 : 0);
            }
            completedRuns += 1;
          }
        }
      }
    }
    expect(completedRuns).toBe(54);
  });

  it('reports truthful handoff branches and neutral completion across 45 native posture routes', () => {
    const containment = [
      ['contain_both', 'Both known paths restricted.'],
      ['contain_staged', 'Staged restrictions; residual exposure remains.'],
      ['contain_host', 'Host isolated; identity-side persistence remains.'],
      ['contain_identity', 'Identity restricted; application foothold remains.'],
      ['contain_monitor', 'Monitoring continued; additional access occurred.'],
    ] as const;
    const communications = [
      ['comms_bounded', 'Bounded holding language proposed.'],
      ['comms_certain', 'Draft correction needed.'],
      ['comms_wait', 'Holding language not prepared.'],
    ] as const;
    const recovery = [
      ['restore_gated', 'Gated plan; release not verified.'],
      ['restore_early', 'Early restoration requested; approval unconfirmed.'],
      ['restore_hold', 'Restoration on hold.'],
    ] as const;
    // The only tracking comparison exception is the newly explicit neutral status.
    // Removing that approved metadata models the previous unspecified outcome.
    const priorMetadata: Scenario = {
      ...scenario,
      statuses: undefined,
      nodes: scenario.nodes.map((node) =>
        node.id === 'ending' ? { ...node, data: { ...node.data, outcome: undefined } } : node
      ),
    };
    let completedRoutes = 0;
    for (const [containId, containLabel] of containment) {
      for (const [commsId, commsLabel] of communications) {
        for (const [recoveryId, recoveryLabel] of recovery) {
          const depth = ['depth_core', 'depth_deep', 'depth_full'][completedRoutes % 3];
          const session = playToHandoff({
            start_config: 'lens_hybrid',
            '3db94b70-4c23-473e-8e11-7a3182f3cf6f': 'org_mid',
            [DEPTH_SETUP_ID]: depth,
            'ce982183-d03b-46bf-83f5-08dd1550e64b':
              completedRoutes % 2 ? 'context_individual' : 'context_group',
            containment_decision: containId,
            communications_decision: commsId,
            recovery_decision: recoveryId,
          });
          expect(session.log.steps.slice(-4).map((step) => step.nodeId)).toEqual([
            'recovery_update',
            'hotwash',
            'result_profile',
            'ending',
          ]);
          const ctx = buildContext(scenario, session.state);
          const resolveNode = (id: string) =>
            resolveTextBindings(
              'legacy',
              scenario.nodes.find((node) => node.id === id)!.data.content,
              ctx
            );
          const ending = resolveNode('ending');
          const profile = resolveNode('result_profile');
          for (const content of [ending, profile]) {
            expect(content).not.toContain('{%');
            for (const [, label] of [...containment, ...communications, ...recovery]) {
              expect(
                content.includes(label),
                `${containId}/${commsId}/${recoveryId}: ${label}`
              ).toBe([containLabel, commsLabel, recoveryLabel].includes(label));
            }
          }
          expect(resolveNode('recovery_update')).toContain(recoveryLabel);
          expect(ending).toContain('not a declaration that the incident is resolved');
          expect(ending).toContain('The app did not capture the discussion or verify the action');
          const debrief = parseDeck(resolveNode('hotwash'));
          expect(debrief.slides.map((slide) => slide.stack.length)).toEqual([1, 1, 1, 1, 1]);
          expect(
            debrief.slides.map((slide) => /^# (.+)$/m.exec(slide.stack[0].content)?.[1])
          ).toEqual(DEBRIEF_HEADINGS);
          const reflection = debrief.slides[4].stack[0].content;
          expect(
            reflection.includes('You also assessed the earlier handoff rehearsal as clear.')
          ).toBe(depth === 'depth_full');
          const result = summarizeRuntimeResult(scenario, session.state, session.nodeId);
          const prior = summarizeRuntimeResult(priorMetadata, session.state, session.nodeId);
          expect(result.complete).toBe(true);
          expect(prior.complete).toBe(true);
          expect(prior.terminalOutcome).toBeNull();
          expect(result.terminalOutcome).toEqual(HANDOFF_OUTCOME);
          expect(result.finalScore).toBeNull();
          expect(prior.finalScore).toBeNull();
          expect(result.matchedOutcome).toBeNull();
          expect(
            outcomePresentation({
              terminalOutcome: result.terminalOutcome,
              statuses: scenario.statuses,
              finalScore: result.finalScore,
            })
          ).toEqual({
            type: 'neutral',
            label: HANDOFF_STATUS.name,
            heading: 'Scenario complete',
            feedback: HANDOFF_OUTCOME.feedback,
            scoreBand: null,
            score: null,
          });
          expect(projectScorm12Completion(prior, { kind: 'none' })).toEqual({
            status: 'completed',
          });
          expect(projectScorm12Completion(result, { kind: 'none' })).toEqual({
            status: 'completed',
          });
          completedRoutes += 1;
        }
      }
    }
    expect(completedRoutes).toBe(45);
  });

  it('uses the bundled inspection and normal Add / Play / Fork paths without remote feeds or fetches', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const matches = getExamplesCatalog().filter((entry) => entry.id === PUBLIC_ID);
    expect(matches).toHaveLength(1);
    const entry = matches[0];
    expect(entry.source).toBe(EXAMPLES_SOURCE.id);
    expect(canRun(entry)).toBe(true);
    expect(entry.durationMinutes).toBeUndefined();
    expect(OFFICIAL_SOURCE_ENABLED).toBe(false);
    expect(getDefaultSources()).toEqual([EXAMPLES_SOURCE]);
    expect(await resolveContent(entry, EXAMPLES_SOURCE)).toEqual(scenario);
    expect((await inspectMarketplaceEntryScenario(entry, EXAMPLES_SOURCE)).status).toBe('ready');
    const play = await performMarketplaceAction('play', PUBLIC_ID, EXAMPLES_SOURCE.id);
    expect(play).not.toBeNull();
    if (!play) return;
    expect(play.destination).toMatch(/^\/player\?launch=1&id=/);
    expect(play.scenario.id).not.toBe(PUBLIC_ID);
    expect(getScenarioOrigin(play.scenario.id)).toMatchObject({
      entryId: PUBLIC_ID,
      relationship: 'saved-copy',
    });
    const repeated = await performMarketplaceAction('play', PUBLIC_ID, EXAMPLES_SOURCE.id);
    expect(repeated?.scenario.id).toBe(play.scenario.id);
    expect(repeated?.reusedSavedCopy).toBe(true);
    const fork = await performMarketplaceAction('fork', PUBLIC_ID, EXAMPLES_SOURCE.id);
    expect(fork).not.toBeNull();
    if (!fork) return;
    expect(fork.scenario.id).not.toBe(play.scenario.id);
    expect(fork.destination).toContain('/builder');
    expect(getScenarioOrigin(fork.scenario.id)).toMatchObject({
      entryId: PUBLIC_ID,
      relationship: 'fork',
    });
    expect(getScenario(fork.scenario.id)?.facilitation).toEqual(scenario.facilitation);
    expect(getScenario(fork.scenario.id)?.statuses).toEqual([HANDOFF_STATUS]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
