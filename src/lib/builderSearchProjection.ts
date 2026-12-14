import { renderMarkup, type MarkupParserId } from '@/lib/markup/parser';
import { getNodeOutputs, type ScenarioNode } from '@/types/scenario';
import { isInputOutput } from '@/components/scene-editor/inputsLogic';
import type { SearchDocument, SearchHit } from './builderSearch';

const BLOCK =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DIV|DL|DT|FIGURE|H[1-6]|HR|LI|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;

function readText(root: Node, mapOffsets = false) {
  const chunks: string[] = [];
  const runs: { node: Text; offset: number; start: number; end: number }[] = [];
  let end = 0;
  let separated = false;
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? '';
      let consumed = 0;
      // Match the browser's whitespace collapse without breaking a word split
      // across inline elements. Keep offsets for a real DOM selection on click.
      for (const { 0: word, index: offset } of text.matchAll(/\S+/g)) {
        if (end && (separated || offset! > consumed)) {
          chunks.push(' ');
          end++;
        }
        chunks.push(word);
        if (mapOffsets)
          runs.push({ node: node as Text, offset: offset!, start: end, end: end + word.length });
        end += word.length;
        consumed = offset! + word.length;
        separated = false;
      }
      separated ||= consumed < text.length;
      return;
    }
    if (
      node.nodeType === Node.ELEMENT_NODE &&
      (node as Element).matches('script, style, [hidden], [aria-hidden="true"]')
    )
      return;
    const block = BLOCK.test(node.nodeName);
    separated ||= block;
    for (const child of node.childNodes) visit(child);
    separated ||= block;
  }
  visit(root);
  return { text: chunks.join(''), runs };
}

function renderText(engine: MarkupParserId, source: string): string {
  // The existing render entry sanitizes HTML. A detached template is inert: it
  // never loads media or mounts interactive markup while the author searches.
  const template = document.createElement('template');
  template.innerHTML = renderMarkup(engine, source, { vars: {} });
  return readText(template.content).text;
}

type CachedDocument = { engine: MarkupParserId; data: ScenarioNode['data']; doc: SearchDocument };

export function createSearchProjection() {
  let previous = new Map<string, CachedDocument>();
  let last: SearchDocument[] = [];
  let lastNodes: readonly ScenarioNode[] | undefined;
  let lastEngine: MarkupParserId | undefined;

  return async function project(
    nodes: readonly ScenarioNode[],
    engine: MarkupParserId,
    signal: AbortSignal
  ): Promise<SearchDocument[]> {
    if (nodes === lastNodes && engine === lastEngine) return last;
    const next = new Map<string, CachedDocument>();
    let sliceStart = performance.now();
    for (const node of nodes) {
      const cached = previous.get(node.id);
      if (cached?.engine === engine && cached.data === node.data) {
        next.set(node.id, cached);
      } else {
        const source = node.data.content ?? '';
        const title = node.data.title || 'Untitled Scene';
        const choices = getNodeOutputs(node)
          .filter((output) => !isInputOutput(output))
          .map(({ id, label }) => ({ id, label: label ?? '' }));
        let rendered = '';
        if (cached?.engine === engine && cached.doc.source === source) {
          rendered = cached.doc.rendered;
        } else if (source) {
          try {
            rendered = renderText(engine, source);
          } catch {
            /* Source search still works on invalid markup. */
          }
        }
        const same =
          cached?.doc.source === source &&
          cached.doc.title === title &&
          cached.doc.rendered === rendered &&
          choices.length === cached.doc.choices.length &&
          choices.every(
            ({ id, label }, i) =>
              cached.doc.choices[i].id === id && cached.doc.choices[i].label === label
          );
        next.set(node.id, {
          engine,
          data: node.data,
          doc: same ? cached.doc : { id: node.id, title, source, rendered, choices },
        });
      }
      if (performance.now() - sliceStart > 8) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        sliceStart = performance.now();
      }
    }
    signal.throwIfAborted();
    previous = next;
    const docs = [...next.values()].map(({ doc }) => doc);
    if (docs.length !== last.length || docs.some((doc, i) => doc !== last[i])) last = docs;
    lastNodes = nodes;
    lastEngine = engine;
    return last;
  };
}

export function findRenderedSearchRange(root: HTMLElement, hit: SearchHit): Range | null {
  const { text, runs } = readText(root, true);
  const from = text.slice(hit.from, hit.to) === hit.match ? hit.from : text.indexOf(hit.match);
  if (from < 0 || !hit.match) return null;
  const to = from + hit.match.length;
  const start = runs.find((run) => run.start <= from && run.end > from);
  const end = runs.find((run) => run.start < to && run.end >= to);
  if (!start || !end) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(start.node, start.offset + from - start.start);
  range.setEnd(end.node, end.offset + to - end.start);
  return range;
}
