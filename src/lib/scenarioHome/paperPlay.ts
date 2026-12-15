import { getNodeOutputs, getStartNode, type Scenario } from '@/types/scenario';
import type { LogicNode } from '@/lib/logic/types';
import type { AuthoredPdfPage } from './authoredPages';

export interface PaperChoice {
  readonly label: string;
  readonly target: string | null;
  readonly condition: string | null;
}
export interface PaperScene {
  readonly id: string;
  readonly title: string;
  readonly unreachable: boolean;
  readonly pages: readonly AuthoredPdfPage[];
  readonly choices: readonly PaperChoice[];
  readonly terminal: boolean;
}

/** Describe a small, unambiguous subset of the existing logic AST. Never evaluate a run,
 * expose computed formulas or guess at an unsupported expression. */
export function paperCondition(ast: LogicNode, scenario: Scenario): string | null {
  let budget = 40;
  function describe(value: LogicNode, depth = 0): string | null {
    if (--budget < 0 || depth > 5 || !value || typeof value !== 'object' || Array.isArray(value))
      return null;
    const entries = Object.entries(value);
    if (entries.length !== 1) return null;
    const [op, raw] = entries[0];
    const args = Array.isArray(raw) ? raw : [raw];
    if (op === 'var' && typeof raw === 'string') {
      const variable = scenario.variables?.find((v) => v.id === raw);
      if (variable?.type === 'boolean') return variable.label || variable.id;
      if (raw.startsWith('_visited.')) {
        const scene = scenario.nodes.find((n) => n.id === raw.slice(9));
        if (scene) return `you visited ${scene.data.title || 'Untitled scene'}`;
      }
      return null;
    }
    if ((op === 'and' || op === 'or') && args.length > 0 && args.length <= 6) {
      const parts = args.map((arg) => describe(arg, depth + 1));
      return parts.every(Boolean)
        ? parts.map((p) => `(${p})`).join(op === 'and' ? ' and ' : ' or ')
        : null;
    }
    if (['==', '===', '!=', '!==', '>', '>=', '<', '<='].includes(op) && args.length === 2) {
      const [left, right] = args;
      if (
        !left ||
        typeof left !== 'object' ||
        Array.isArray(left) ||
        Object.keys(left).length !== 1 ||
        typeof left.var !== 'string'
      )
        return null;
      const variable = scenario.variables?.find((v) => v.id === left.var);
      if (!variable || !['string', 'number', 'boolean'].includes(typeof right)) return null;
      const labels: Record<string, string> = {
        '==': 'is',
        '===': 'is',
        '!=': 'is not',
        '!==': 'is not',
        '>': 'is greater than',
        '>=': 'is at least',
        '<': 'is less than',
        '<=': 'is at most',
      };
      return `${variable.label || variable.id} ${labels[op]} ${String(right)}`;
    }
    return null;
  }
  const phrase = describe(ast);
  return phrase ? `If ${phrase}` : null;
}

/** Only public authored surfaces and routing labels cross into the print document. Private
 * notes, quiz answer keys, facilitation documents and runtime values are never copied. */
export function paperPlayScenes(
  scenario: Scenario,
  pages: readonly AuthoredPdfPage[]
): PaperScene[] {
  const nodes = new Map(scenario.nodes.map((n) => [n.id, n]));
  const edges = new Map<string, typeof scenario.edges>();
  for (const edge of scenario.edges) {
    const list = edges.get(edge.source) ?? [];
    list.push(edge);
    edges.set(edge.source, list);
  }
  const outputsFor = (id: string) =>
    getNodeOutputs(nodes.get(id)!)
      .map((output, index) => ({ output, order: output.order ?? index }))
      .sort((a, b) => a.order - b.order)
      .map((x) => x.output);
  const routesFor = (id: string) => {
    const outputs = outputsFor(id);
    return outputs.map((output) => ({
      output,
      edges: (edges.get(id) ?? []).filter(
        (e) => e.sourceHandle === output.id || (e.sourceHandle == null && outputs.length === 1)
      ),
    }));
  };
  const start = getStartNode(scenario);
  const order = start ? [start.id] : [];
  const reachable = new Set(order);
  for (let i = 0; i < order.length; i++) {
    for (const { edges: routes } of routesFor(order[i]))
      for (const edge of routes) {
        if (nodes.has(edge.target) && !reachable.has(edge.target)) {
          reachable.add(edge.target);
          order.push(edge.target);
        }
      }
  }
  order.push(...scenario.nodes.filter((n) => !reachable.has(n.id)).map((n) => n.id));
  const pageGroups = new Map<string, AuthoredPdfPage[]>();
  for (const page of pages) {
    const id = scenario.nodes[page.scene - 1]?.id;
    if (!id) continue;
    const group = pageGroups.get(id) ?? [];
    group.push(page);
    pageGroups.set(id, group);
  }
  return order.map((id) => {
    const node = nodes.get(id)!;
    const choices = routesFor(id).flatMap(({ output, edges: routes }, index): PaperChoice[] => {
      const label = output.label?.trim() || `Choice ${index + 1}`;
      if (!routes.length) return [{ label, target: null, condition: null }];
      return routes.map((edge, routeIndex) => {
        const logic = edge.data?.logic;
        const conditions = [logic?.visibility?.condition, logic?.guard].filter(
          (c): c is LogicNode => c !== undefined
        );
        let condition: string | null = null;
        if (conditions.length)
          condition =
            paperCondition(
              conditions.length === 1 ? conditions[0] : { and: conditions },
              scenario
            ) ?? 'Only in some runs';
        if (edge.data?.condition) condition = 'Only in some runs';
        if (logic?.once)
          condition = [condition, 'Only if you have not taken this choice before']
            .filter(Boolean)
            .join('. ');
        if (routes.length > 1)
          condition = [`Route ${routeIndex + 1}: use the first available route`, condition]
            .filter(Boolean)
            .join('. ');
        return { label, target: nodes.has(edge.target) ? edge.target : null, condition };
      });
    });
    return {
      id,
      title: node.data.title?.trim() || 'Untitled scene',
      unreachable: !reachable.has(id),
      pages: pageGroups.get(id) ?? [],
      choices,
      terminal: getNodeOutputs(node).length === 0,
    };
  });
}
