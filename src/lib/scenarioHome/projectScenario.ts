import { resolveEndingStatus } from '@/lib/endingStatuses';
import { isPlayTerminal } from '@/lib/runtime/resultSummary';
import {
  summarizeSceneModes,
  type EffectiveSceneMode,
  type SceneModeSummary,
} from '@/lib/sceneModeSummary';
import type {
  FacilitationRuntimeSharingDefault,
  ScenarioMarkup,
  OutputType,
  Scenario,
  ScenarioNode,
} from '@/types/scenario';
import {
  getEdgeRules,
  getEnterRules,
  getExitRules,
  getNodeOutputs,
  getStartNode,
  resolveFacilitationRuntimeSharingDefault,
} from '@/types/scenario';

export interface ScenarioHomeFacts {
  scenes: number;
  paths: number;
  branchScenes: number;
  endings: number;
  estimatedMinutes: number;
  sceneModes: SceneModeSummary;
}

export interface CountedLabel<T extends string = string> {
  id: T;
  label: string;
  count: number;
}

type MarkupEngine = ScenarioMarkup['engine'];

export interface ScenarioContentSummary {
  summary: string;
  sceneModes: CountedLabel<EffectiveSceneMode>[];
  contentTypes: CountedLabel[];
  outputKinds: CountedLabel<OutputType>[];
  inputKinds: CountedLabel<OutputType>[];
  markup: 'legacy' | 'markdoc' | 'remark';
}

export interface ScenarioStateSummary {
  summary: string;
  variables: number;
  computedValues: number;
  gatedPaths: number;
  mutatingRules: number;
  variableTypes: CountedLabel[];
}

export interface ProjectedEnding {
  sceneId: string;
  title: string;
  type: 'success' | 'failure' | 'neutral' | 'unspecified';
  statusId?: string;
  statusName?: string;
  score?: number;
}

export interface ScenarioEndingsSummary {
  summary: string;
  runtimeEndings: ProjectedEnding[];
  rankedOutcomeRules: number;
  reusableStatuses: number;
}

export interface ScenarioFacilitationSummary {
  scenesWithContext: number;
  supportDocuments: number;
  runtimeSharingDefault: FacilitationRuntimeSharingDefault;
}

export interface ScenarioTechnicalSummary {
  summary: string;
  scenarioId: string;
  schemaVersion: string;
  entrySceneId: string | null;
  theme: 'default' | 'custom';
  markup: 'legacy' | 'markdoc' | 'remark';
  /** True when the file declares `settings.markup`; false means the engine
   * comes from this browser's markup setting, exactly as the Player resolves it. */
  markupDeclared: boolean;
  undoModel: 'linear' | 'tree';
  allowBackNavigation: boolean;
  allowReplay: boolean;
  assetReferences: number;
}

export interface ScenarioHomeProjection {
  facts: ScenarioHomeFacts;
  content: ScenarioContentSummary;
  state: ScenarioStateSummary;
  endings: ScenarioEndingsSummary;
  facilitation: ScenarioFacilitationSummary;
  technical: ScenarioTechnicalSummary;
}

const OUTPUT_LABELS: Record<OutputType, string> = {
  button: 'Buttons',
  link: 'Links',
  area: 'Areas',
  custom: 'Custom outputs',
  text: 'Text inputs',
  number: 'Number inputs',
  enum: 'Single-select inputs',
  boolean: 'Checkbox inputs',
  multi: 'Multi-select inputs',
  submit: 'Submit actions',
};

const INPUT_KINDS = new Set<OutputType>(['text', 'number', 'enum', 'boolean', 'multi']);

function countBy<T extends string>(values: readonly T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function outputType(node: ScenarioNode, index: number): OutputType {
  return getNodeOutputs(node)[index]?.type ?? 'button';
}

function countedOutputs(scenario: Scenario): CountedLabel<OutputType>[] {
  const kinds = scenario.nodes.flatMap((node) =>
    getNodeOutputs(node).map((_output, index) => outputType(node, index))
  );
  return [...countBy(kinds)].map(([id, count]) => ({ id, label: OUTPUT_LABELS[id], count }));
}

function countedContentTypes(scenario: Scenario): CountedLabel[] {
  const values = scenario.nodes.map((node) => node.data.contentType ?? 'markdown');
  return [...countBy(values)].map(([id, count]) => ({
    id,
    label: id === 'slides' ? 'Slides content' : id === 'html' ? 'HTML content' : 'Markdown content',
    count,
  }));
}

function trueBranchSceneCount(scenario: Scenario): number {
  const nodeIds = new Set(scenario.nodes.map((node) => node.id));
  const routedEdges = new Map<string, number>();
  for (const edge of scenario.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    routedEdges.set(edge.source, (routedEdges.get(edge.source) ?? 0) + 1);
  }
  return [...routedEdges.values()].filter((count) => count >= 2).length;
}

function projectedEndings(scenario: Scenario): ProjectedEnding[] {
  return scenario.nodes.flatMap((node) => {
    if (!isPlayTerminal(scenario, node.id)) return [];
    const outcome = node.data.outcome;
    const status = resolveEndingStatus(outcome, scenario.statuses);
    return [
      {
        sceneId: node.id,
        title: node.data.title || 'Ending',
        type: status?.semanticType ?? outcome?.type ?? 'unspecified',
        ...(outcome?.statusId ? { statusId: outcome.statusId } : {}),
        ...(status ? { statusName: status.name } : {}),
        ...(outcome?.score === undefined ? {} : { score: outcome.score }),
      },
    ];
  });
}

function actionRuleCount(scenario: Scenario): number {
  const nodeRules = scenario.nodes.flatMap((node) => [
    ...getEnterRules(node.data.logic),
    ...getExitRules(node.data.logic),
  ]);
  const edgeRules = scenario.edges.flatMap((edge) => getEdgeRules(edge.data?.logic));
  return [...nodeRules, ...edgeRules].filter((rule) => (rule.do?.length ?? 0) > 0).length;
}

function gatedPathCount(scenario: Scenario): number {
  return scenario.edges.filter(
    (edge) => edge.data?.logic?.visibility !== undefined || edge.data?.logic?.guard !== undefined
  ).length;
}

function referencedAssetCount(scenario: Scenario): number {
  const refs = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.startsWith('asset:sha256-')) refs.add(value);
  };
  add(scenario.meta.cover?.image);
  for (const node of scenario.nodes) {
    add(node.data.image?.src);
    add(node.data.video?.src);
    add(node.data.video?.poster);
  }
  return refs.size;
}

function summaryCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Project one local Scenario into display-only facts and disclosure summaries.
 * The projection is pure: it does not read storage, fetch media, or infer ownership.
 */
export function projectScenario(
  scenario: Scenario,
  browserEngine: MarkupEngine = 'markdoc'
): ScenarioHomeProjection {
  const sceneModes = summarizeSceneModes(scenario);
  const runtimeEndings = projectedEndings(scenario);
  const outputKinds = countedOutputs(scenario);
  const inputKinds = outputKinds.filter((item) => INPUT_KINDS.has(item.id));
  const variables = scenario.variables?.length ?? 0;
  const computedValues = scenario.computed?.length ?? 0;
  const gatedPaths = gatedPathCount(scenario);
  const mutatingRules = actionRuleCount(scenario);
  // Same resolution the Player and Builder use. The old `?? 'legacy'` fallback
  // labelled every undeclared Scenario (for example a fresh AI import) as
  // Legacy while it actually rendered with the browser engine, Markdoc by default.
  // Inlined rather than imported from markup/parser so this page does not load
  // every markup engine; markup/parser `engineForScenario` is the reference.
  const declared = scenario.settings?.markup;
  const markupDeclared =
    declared?.v === 1 &&
    (declared.engine === 'legacy' || declared.engine === 'markdoc' || declared.engine === 'remark');
  const markup: MarkupEngine = markupDeclared ? declared.engine : browserEngine;
  const entrySceneId = getStartNode(scenario)?.id ?? null;
  const estimatedMinutes = Math.max(
    scenario.nodes.length === 0 ? 0 : 1,
    Math.round((scenario.nodes.length * 25 + scenario.edges.length * 5) / 60)
  );
  const variableTypes = [
    ...countBy((scenario.variables ?? []).map((variable) => variable.type)),
  ].map(([id, count]) => ({ id, label: id, count }));
  const scenesWithContext = scenario.nodes.filter((node) =>
    [node.data.perspectiveContext, node.data.presenterNotes, node.data.aiGuidance].some(
      (value) => typeof value === 'string' && value.trim().length > 0
    )
  ).length;

  return {
    facts: {
      scenes: scenario.nodes.length,
      paths: scenario.edges.length,
      branchScenes: trueBranchSceneCount(scenario),
      endings: runtimeEndings.length,
      estimatedMinutes,
      sceneModes,
    },
    content: {
      summary: sceneModes.text,
      sceneModes: sceneModes.modes.map(({ mode, label, count }) => ({ id: mode, label, count })),
      contentTypes: countedContentTypes(scenario),
      outputKinds,
      inputKinds,
      markup,
    },
    state: {
      summary: [
        summaryCount(variables, 'variable'),
        summaryCount(computedValues, 'computed value'),
        summaryCount(gatedPaths, 'gated path'),
      ].join(', '),
      variables,
      computedValues,
      gatedPaths,
      mutatingRules,
      variableTypes,
    },
    endings: {
      summary: [
        summaryCount(runtimeEndings.length, 'runtime ending'),
        summaryCount(scenario.outcomeRules?.length ?? 0, 'ranked rule'),
      ].join(', '),
      runtimeEndings,
      rankedOutcomeRules: scenario.outcomeRules?.length ?? 0,
      reusableStatuses: scenario.statuses?.length ?? 0,
    },
    facilitation: {
      scenesWithContext,
      supportDocuments: scenario.facilitation?.supportDocuments?.length ?? 0,
      runtimeSharingDefault: resolveFacilitationRuntimeSharingDefault(scenario.facilitation),
    },
    technical: {
      summary: `Schema ${scenario.version}, ${entrySceneId ? 'Entry Scene recorded' : 'No entry Scene'}`,
      scenarioId: scenario.id,
      schemaVersion: scenario.version,
      entrySceneId,
      theme: scenario.settings?.theme ? 'custom' : 'default',
      markup,
      markupDeclared,
      undoModel: scenario.settings?.undoModel ?? 'linear',
      allowBackNavigation: scenario.settings?.allowBackNavigation ?? true,
      allowReplay: scenario.settings?.allowReplay ?? true,
      assetReferences: referencedAssetCount(scenario),
    },
  };
}
