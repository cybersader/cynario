import type { Scenario } from '../../src/types/scenario';

const paragraph =
  'The fictional harbor team checks the radio, records the time, and asks the relief crew to confirm the next action. Nobody should assume the backup desk has received a message until it is acknowledged. ';
const node = (id: string, title: string, content: string, outputs = 1) => ({
  id,
  type: 'node' as const,
  position: { x: 0, y: 0 },
  data: {
    title,
    content,
    sceneMode: 'decision' as const,
    presenterNotes: 'PRIVATE-FACILITATOR-SENTINEL',
    outputs: Array.from({ length: outputs }, (_, i) => ({
      id: `out-${i}`,
      label: i
        ? `Ask relief crew ${i} to confirm the complete status before leaving the harbor operations desk`
        : 'Call the vendor',
    })),
  },
});
export const authoredPdfStress: Scenario = {
  id: 'paper-stress',
  version: '3.0',
  startNodeId: 'start',
  meta: {
    title: 'Harbor paper exercise',
    created: '2026-12-08T00:00:00Z',
    modified: '2026-12-08T00:00:00Z',
  },
  variables: [
    { id: 'calledVendor', label: 'you called the vendor', type: 'boolean', initial: false },
  ],
  nodes: [
    node(
      'end',
      'The desk is ready',
      'The relief crew confirms the handover. Record what you learned.',
      0
    ),
    node(
      'start',
      'The night shift begins with a delayed message from the harbor operations desk and a decision about who should be contacted first',
      '# First briefing\n\n' +
        paragraph.repeat(4) +
        '\n\n## Choose a response\n\nCheck the radio log before making a choice.',
      7
    ),
    node(
      'long',
      'A long incident account',
      Array.from({ length: 18 }, (_, i) => `## Update ${i + 1}\n\n${paragraph.repeat(3)}`).join(
        '\n\n'
      )
    ),
    node(
      'code',
      'Radio system diagnostics',
      '## Diagnostic output\n\n```text\n' +
        ('VERIFY_CHANNEL_WITH_NO_BREAK_'.repeat(35) + '\n').repeat(12) +
        '```\n\nFinal diagnostic line.'
    ),
    node(
      'table',
      'Shift roster',
      '| ' +
        Array.from({ length: 10 }, (_, i) => `Station ${i + 1}`).join(' | ') +
        ' |\n|' +
        Array(10).fill('---').join('|') +
        '|\n' +
        Array.from(
          { length: 18 },
          (_, i) => '| ' + Array(10).fill(`CREW_${i}_READY_FOR_HANDOVER`).join(' | ') + ' |'
        ).join('\n')
    ),
    {
      ...node(
        'slides',
        'Radio briefing slides',
        Array.from(
          { length: 8 },
          (_, i) =>
            `## Briefing ${i + 1}\n\n${paragraph}\n\n<p class="fragment">The final build is visible.</p>\n<!-- notes: PRIVATE-SLIDE-SENTINEL -->`
        ).join('\n---\n')
      ),
      data: {
        ...node('', '', '').data,
        title: 'Radio briefing slides',
        sceneMode: 'slides',
        content: Array.from(
          { length: 8 },
          (_, i) =>
            `## Briefing ${i + 1}\n\n${paragraph}\n\n<p class="fragment">The final build is visible.</p>\n<!-- notes: PRIVATE-SLIDE-SENTINEL -->`
        ).join('\n---\n'),
      },
    },
    node(
      'condition',
      'Before making the next call',
      'Public instructions.\n\n{% if calledVendor %}\nThe vendor has answered.\n{% /if %}\n\nYour current status: {{ calledVendor }}',
      2
    ),
    {
      ...node('image', 'Image with a description', 'Inspect the diagram.'),
      data: {
        ...node('', '', '').data,
        title: 'Image with a description',
        content: 'Inspect the diagram.',
        sceneMode: 'image',
        image: {
          v: 1,
          src: 'asset:sha256-synthetic-missing',
          accessibility: { kind: 'described', description: 'A harbor desk with two radios.' },
        },
      },
    },
    {
      ...node('image-plain', 'Image without a description', ''),
      data: {
        ...node('', '', '').data,
        title: 'Image without a description',
        content: '',
        sceneMode: 'image',
      },
    },
    {
      ...node('video', 'Video briefing', 'Read the transcript before continuing.'),
      data: {
        ...node('', '', '').data,
        title: 'Video briefing',
        content: 'Read the transcript before continuing.',
        sceneMode: 'video',
      },
    },
    {
      ...node('quiz', 'Knowledge check', 'Which radio should you use?'),
      data: {
        ...node('', '', '').data,
        title: 'Knowledge check',
        content: 'Which radio should you use?',
        sceneMode: 'quiz',
        outputs: [
          { id: 'out-0', label: 'Use the primary radio', metadata: { mark: 'correct', answerKey: 'PRIVATE-ANSWER-KEY' } },
          { id: 'out-1', label: 'Use the backup radio', metadata: { mark: 'wrong' } },
        ],
      },
    },
    ...Array.from({ length: 5 }, (_, i) =>
      node(`deep-${i}`, `Relay ${i + 1}`, 'Continue the message relay.')
    ),
    node('unreachable', 'Spare exercise', 'This scene is not connected to the start.', 0),
  ],
  edges: [
    { id: 'quiz-backup', source: 'quiz', sourceHandle: 'out-1', target: 'end' },
    ...['long', 'code', 'table', 'slides', 'condition', 'image', 'video'].map((target, i) => ({
      id: `start-${i}`,
      source: 'start',
      sourceHandle: `out-${i}`,
      target,
    })),
    ...['long', 'code', 'table', 'slides', 'image', 'image-plain', 'video', 'quiz'].map(
      (source, i) => ({ id: `to-deep-${i}`, source, sourceHandle: 'out-0', target: 'deep-0' })
    ),
    {
      id: 'conditional',
      source: 'condition',
      sourceHandle: 'out-0',
      target: 'quiz',
      data: { logic: { visibility: { gate: 'show', condition: { var: 'calledVendor' } } } },
    },
    {
      id: 'fallback',
      source: 'condition',
      sourceHandle: 'out-1',
      target: 'image-plain',
      data: { logic: { guard: { fn: 'unknown', args: [] } } },
    },
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `deep-edge-${i}`,
      source: `deep-${i}`,
      sourceHandle: 'out-0',
      target: i === 4 ? 'end' : `deep-${i + 1}`,
    })),
  ],
};
