import type { ContentFingerprint } from './learning/contentFingerprint';
import type { CurrentScenario, LogicRule, ScenarioEdge, ScenarioNode } from '@/types/scenario';
import {
  getNodeOutputs,
  getStartNode,
  resolveFacilitationRuntimeSharingDefault,
} from '@/types/scenario';
import type { CurrentSchemaVersion } from '@/types/schemaVersion';

export const AI_EDIT_ENTITY_INDEX_FORMAT = 'cynario-ai-edit-entity-index/1' as const;

const READ_ONLY_UNSUPPORTED = 'read-only-unsupported' as const;

type ReadOnlySupport = typeof READ_ONLY_UNSUPPORTED;
type LogicOwnerKind = 'scene' | 'path';
type LogicLifecycle = 'enter' | 'exit' | 'path';

export interface AiEditEntityIndexTarget {
  scenarioId: string;
  schemaVersion: CurrentSchemaVersion;
  baseFingerprint: ContentFingerprint;
}

export interface AiEditSceneCoordinate {
  id: string;
  type: ScenarioNode['type'];
  title: string;
  sceneMode: NonNullable<ScenarioNode['data']['sceneMode']> | null;
  position: ScenarioNode['position'];
  isEntry: boolean;
  outputIds: string[];
  incomingPathIds: string[];
  outgoingPathIds: string[];
}

export interface AiEditOutputCoordinate {
  id: string;
  sceneId: string;
  type: NonNullable<ReturnType<typeof getNodeOutputs>[number]['type']>;
  label: string | null;
  order: number;
  connectedPathIds: string[];
  targetSceneIds: string[];
  capturesVariableId: string | null;
}

export interface AiEditPathCoordinate {
  id: string;
  fromSceneId: string;
  outputId: string | null;
  toSceneId: string;
  label: string | null;
}

interface ScenarioOwnedReadOnlyCoordinate {
  ownerScenarioId: string;
  operationSupport: ReadOnlySupport;
}

export interface AiEditReadOnlyEntities {
  operationSupport: ReadOnlySupport;
  variables: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      label: string;
      type: NonNullable<CurrentScenario['variables']>[number]['type'];
      scope: NonNullable<CurrentScenario['variables']>[number]['scope'] | 'scenario';
    }
  >;
  computedValues: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      label: string;
      type: NonNullable<CurrentScenario['computed']>[number]['type'];
    }
  >;
  legacySegments: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      label: string;
    }
  >;
  outcomeRules: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      ending: string;
      scoreBand: string | null;
    }
  >;
  endingStatuses: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      label: string;
      semanticType: NonNullable<CurrentScenario['statuses']>[number]['semanticType'];
    }
  >;
  supportDocuments: Array<
    ScenarioOwnedReadOnlyCoordinate & {
      id: string;
      title: string;
    }
  >;
  facilitation: ScenarioOwnedReadOnlyCoordinate & {
    runtimeSharingDefault: ReturnType<typeof resolveFacilitationRuntimeSharingDefault>;
  };
  logicRules: Array<{
    id: string;
    ownerKind: LogicOwnerKind;
    ownerId: string;
    ownerLabel: string | null;
    lifecycle: LogicLifecycle;
    operationSupport: ReadOnlySupport;
  }>;
  branches: Array<{
    id: string;
    ruleId: string;
    ownerKind: LogicOwnerKind;
    ownerId: string;
    ownerLabel: string | null;
    lifecycle: LogicLifecycle;
    operationSupport: ReadOnlySupport;
  }>;
}

export interface AiEditKitEntityIndex {
  format: typeof AI_EDIT_ENTITY_INDEX_FORMAT;
  target: AiEditEntityIndexTarget;
  entrySceneId: string | null;
  scenes: AiEditSceneCoordinate[];
  outputs: AiEditOutputCoordinate[];
  paths: AiEditPathCoordinate[];
  readOnlyEntities: AiEditReadOnlyEntities;
}

interface StoredRuleOwner {
  kind: LogicOwnerKind;
  id: string;
  label: string | null;
  lifecycle: LogicLifecycle;
  rules: readonly LogicRule[];
}

function storedRuleOwners(scenario: CurrentScenario): StoredRuleOwner[] {
  const owners: StoredRuleOwner[] = [];
  for (const scene of scenario.nodes) {
    if (scene.data.logic?.enter !== undefined) {
      owners.push({
        kind: 'scene',
        id: scene.id,
        label: scene.data.title,
        lifecycle: 'enter',
        rules: scene.data.logic.enter,
      });
    }
    if (scene.data.logic?.exit !== undefined) {
      owners.push({
        kind: 'scene',
        id: scene.id,
        label: scene.data.title,
        lifecycle: 'exit',
        rules: scene.data.logic.exit,
      });
    }
  }
  for (const path of scenario.edges) {
    if (path.data?.logic?.rules !== undefined) {
      owners.push({
        kind: 'path',
        id: path.id,
        label: path.data.label ?? null,
        lifecycle: 'path',
        rules: path.data.logic.rules,
      });
    }
  }
  return owners;
}

function connectedPathsForOutput(
  edges: readonly ScenarioEdge[],
  sceneId: string,
  outputId: string
): ScenarioEdge[] {
  return edges.filter((edge) => edge.source === sceneId && edge.sourceHandle === outputId);
}

/**
 * Project deterministic, ID-addressed coordinates from one canonical Scenario.
 * This is an aid for the four shipped structural operations, never a second
 * Scenario authority. Legacy synthetic logic-rule helpers are deliberately not used.
 */
export function createAiEditKitEntityIndex(
  scenario: CurrentScenario,
  target: AiEditEntityIndexTarget
): AiEditKitEntityIndex {
  const entrySceneId = getStartNode(scenario)?.id ?? null;
  const scenes = scenario.nodes.map((scene): AiEditSceneCoordinate => {
    const outputIds = getNodeOutputs(scene).map((output) => output.id);
    return {
      id: scene.id,
      type: scene.type,
      title: scene.data.title,
      sceneMode: scene.data.sceneMode ?? null,
      position: { ...scene.position },
      isEntry: scene.id === entrySceneId,
      outputIds,
      incomingPathIds: scenario.edges
        .filter((path) => path.target === scene.id)
        .map((path) => path.id),
      outgoingPathIds: scenario.edges
        .filter((path) => path.source === scene.id)
        .map((path) => path.id),
    };
  });

  const outputs: AiEditOutputCoordinate[] = [];
  for (const scene of scenario.nodes) {
    getNodeOutputs(scene).forEach((output, index) => {
      const connectedPaths = connectedPathsForOutput(scenario.edges, scene.id, output.id);
      outputs.push({
        id: output.id,
        sceneId: scene.id,
        type: output.type ?? 'button',
        label: output.label ?? null,
        order: output.order ?? index,
        connectedPathIds: connectedPaths.map((path) => path.id),
        targetSceneIds: connectedPaths.map((path) => path.target),
        capturesVariableId: output.input?.var ?? null,
      });
    });
  }

  const paths = scenario.edges.map(
    (path): AiEditPathCoordinate => ({
      id: path.id,
      fromSceneId: path.source,
      outputId: path.sourceHandle ?? null,
      toSceneId: path.target,
      label: path.data?.label ?? null,
    })
  );

  const ruleOwners = storedRuleOwners(scenario);
  const logicRules = ruleOwners.flatMap((owner) =>
    owner.rules.map((rule) => ({
      id: rule.id,
      ownerKind: owner.kind,
      ownerId: owner.id,
      ownerLabel: owner.label,
      lifecycle: owner.lifecycle,
      operationSupport: READ_ONLY_UNSUPPORTED,
    }))
  );
  const branches = ruleOwners.flatMap((owner) =>
    owner.rules.flatMap((rule) =>
      (rule.branches ?? []).map((branch) => ({
        id: branch.id,
        ruleId: rule.id,
        ownerKind: owner.kind,
        ownerId: owner.id,
        ownerLabel: owner.label,
        lifecycle: owner.lifecycle,
        operationSupport: READ_ONLY_UNSUPPORTED,
      }))
    )
  );

  return {
    format: AI_EDIT_ENTITY_INDEX_FORMAT,
    target: { ...target },
    entrySceneId,
    scenes,
    outputs,
    paths,
    readOnlyEntities: {
      operationSupport: READ_ONLY_UNSUPPORTED,
      variables: (scenario.variables ?? []).map((variable) => ({
        id: variable.id,
        label: variable.label,
        type: variable.type,
        scope: variable.scope ?? 'scenario',
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      computedValues: (scenario.computed ?? []).map((computed) => ({
        id: computed.id,
        label: computed.label,
        type: computed.type,
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      legacySegments: (scenario.segments ?? []).map((segment) => ({
        id: segment.id,
        label: segment.label,
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      outcomeRules: (scenario.outcomeRules ?? []).map((rule) => ({
        id: rule.id,
        ending: rule.ending,
        scoreBand: rule.scoreBand ?? null,
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      endingStatuses: (scenario.statuses ?? []).map((status) => ({
        id: status.id,
        label: status.name,
        semanticType: status.semanticType,
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      supportDocuments: (scenario.facilitation?.supportDocuments ?? []).map((document) => ({
        id: document.id,
        title: document.title,
        ownerScenarioId: scenario.id,
        operationSupport: READ_ONLY_UNSUPPORTED,
      })),
      facilitation: {
        ownerScenarioId: scenario.id,
        runtimeSharingDefault: resolveFacilitationRuntimeSharingDefault(scenario.facilitation),
        operationSupport: READ_ONLY_UNSUPPORTED,
      },
      logicRules,
      branches,
    },
  };
}
