/**
 * Icons for printed pages, built as SVG elements (no markup strings), so the sandboxed print
 * document can show them. Shapes mirror the app's own icons: the Narrative Map scene glyphs
 * (NarrativeSceneGlyph.svelte) and the run review line icons (runReviewIcons.ts).
 */
import type { NarrativeSceneKind } from '@/lib/scenarioTopology';
import { RUN_REVIEW_ICON_PATHS, type RunReviewIconName } from './runReviewIcons';

const SVG = 'http://www.w3.org/2000/svg';
type Shape = readonly [tag: 'path' | 'rect' | 'circle', attrs: Readonly<Record<string, string>>];

/** Same shapes as NarrativeSceneGlyph.svelte (12 px grid); a test keeps them in step. */
export function sceneGlyphShapes(kind: NarrativeSceneKind): readonly Shape[] {
  switch (kind) {
    case 'start':
      return [['path', { d: 'M2 1v10l9-5z', fill: 'currentColor' }]];
    case 'decision':
      return [['path', { d: 'M6 1l5 5-5 5-5-5z', fill: 'currentColor' }]];
    case 'slides':
      return [
        [
          'rect',
          {
            x: '1.2',
            y: '2.2',
            width: '9.6',
            height: '7.6',
            rx: '1.2',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '1.6',
          },
        ],
      ];
    case 'other':
      return [
        [
          'path',
          {
            d: 'M3 1.5h6l2.5 4.5L9 10.5H3L.5 6z',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '1.4',
          },
        ],
      ];
    default:
      return [
        [
          'circle',
          {
            cx: '6',
            cy: '6',
            r: '4.5',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '1.6',
          },
        ],
        kind === 'failure'
          ? [
              'path',
              {
                d: 'm4.4 4.4 3.2 3.2m0-3.2L4.4 7.6',
                stroke: 'currentColor',
                'stroke-width': '1.2',
              },
            ]
          : ['circle', { cx: '6', cy: '6', r: '1.5', fill: 'currentColor' }],
      ];
  }
}

function svg(doc: Document, viewBox: string, size: number, className: string): SVGSVGElement {
  const node = doc.createElementNS(SVG, 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('width', String(size));
  node.setAttribute('height', String(size));
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('class', className);
  return node;
}

export function sceneGlyph(doc: Document, kind: NarrativeSceneKind, size = 11): SVGSVGElement {
  const node = svg(doc, '0 0 12 12', size, `glyph glyph-${kind}`);
  for (const [tag, attrs] of sceneGlyphShapes(kind)) {
    const shape = doc.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    node.append(shape);
  }
  return node;
}

export function lineIcon(doc: Document, name: RunReviewIconName, size = 14): SVGSVGElement {
  const node = svg(doc, '0 0 24 24', size, `line-icon line-icon-${name}`);
  const path = doc.createElementNS(SVG, 'path');
  for (const [k, v] of Object.entries({
    d: RUN_REVIEW_ICON_PATHS[name],
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.9',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    path.setAttribute(k, v);
  node.append(path);
  return node;
}
