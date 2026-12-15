import type { Scenario } from '@/types/scenario';
import { buildNarrativeTopology, type NarrativeTopology } from '@/lib/scenarioTopology';

/** Same story order, chapters and branches as Scenario Detail. Do not carry the interactive
 * map's hover previews or choice text into a titles-only facilitator projection. */
export function runNarrativeMap(
  scenario: Scenario,
  visited: { has(id: string): boolean },
  /** Visited Scene titles as the run showed them (bindings resolved); others stay authored. */
  shownTitles?: ReadonlyMap<string, string>
) {
  if (!scenario.nodes.length || scenario.nodes.length > 200 || scenario.edges.length > 1000)
    return null;
  const topology = buildNarrativeTopology(scenario);
  const paths = topology.paths.map((p) => ({ ...p, labels: [] as string[] }));
  const outgoing = new Map<string, typeof paths>();
  for (const p of paths) {
    const group = outgoing.get(p.source) ?? [];
    group.push(p);
    outgoing.set(p.source, group);
  }
  const scenes = topology.scenes.map((s) => {
    const title = (visited.has(s.id) && shownTitles?.get(s.id)) || s.title;
    return { ...s, title, preview: title, outgoing: outgoing.get(s.id) ?? [] };
  });
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const safe: NarrativeTopology = {
    ...topology,
    scenes,
    paths,
    chapters: topology.chapters.map((c) => ({
      name: c.name,
      scenes: c.scenes.map((s) => byId.get(s.id)!),
    })),
  };
  return { topology: safe, visitedIds: scenes.filter((s) => visited.has(s.id)).map((s) => s.id) };
}
export type RunNarrativeMapData = NonNullable<ReturnType<typeof runNarrativeMap>>;
