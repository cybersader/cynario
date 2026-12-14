import { v4 as uuidv4 } from 'uuid';
import { get } from 'svelte/store';
import type { Connection } from '@xyflow/svelte';
import { getNodeOutputs, getStartNode, type ScenarioEdge } from '@/types/scenario';
import { currentScenario, addPlacedChoice, addEdge, connectOutput } from '@/stores/scenarioStore';
import { startTransaction, commitTransaction, isTransactionActive } from '@/stores/historyStore';
import { PATH_LABELS } from '@/stores/settingsStore';

// An authoring-only handle, never persisted as an output or edge sourceHandle.
export const ADD_OUTPUT_HANDLE = '__add-output__';

/** Reject invalid + handle drops before Svelte Flow can insert a temporary edge. */
export function isValidCanvasConnection(
  connection: Pick<Connection, 'source' | 'target'> & { sourceHandle?: string | null }
): boolean {
  if (connection.sourceHandle !== ADD_OUTPUT_HANDLE) return true;
  const scenario = get(currentScenario);
  return (
    !!scenario &&
    scenario.nodes.some((node) => node.id === connection.source) &&
    scenario.nodes.some((node) => node.id === connection.target) &&
    connection.source !== connection.target &&
    getStartNode(scenario)?.id !== connection.target
  );
}

/** The same connection callback handles existing outputs and the new-output affordance. */
export function connectCanvasHandles(connection: Connection): ScenarioEdge | null {
  if (!connection.source || !connection.target) return null;
  if (connection.sourceHandle !== ADD_OUTPUT_HANDLE) {
    const edge: ScenarioEdge = {
      id: uuidv4(),
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle ?? undefined,
    };
    addEdge(edge);
    return edge;
  }

  const scenario = get(currentScenario);
  const source = scenario?.nodes.find((node) => node.id === connection.source);
  if (!source || !isValidCanvasConnection(connection)) return null;

  // Keep the existing canvas placement behavior, but include the edge in the
  // same history entry. Merely starting/canceling a drag never writes anything.
  const ownsTransaction = !isTransactionActive();
  if (ownsTransaction) startTransaction('Add and connect path');
  const output = addPlacedChoice(
    source.id,
    { type: 'button', label: `New ${PATH_LABELS.pathLower}`, order: getNodeOutputs(source).length },
    { content: source.data.content ?? '', at: null }
  );
  const edge = connectOutput(source.id, output.id, connection.target);
  if (ownsTransaction) commitTransaction();
  return edge;
}

interface DragEndState {
  isValid: boolean | null;
  fromHandle: { id: string | null; nodeId: string; type: 'source' | 'target' } | null;
}

/** Hidden target handles are tiny; dropping the + on any part of a Scene also connects. */
export function finishAddOutputDrag(
  event: MouseEvent | TouchEvent,
  state: DragEndState
): ScenarioEdge | null {
  const handle = state.fromHandle;
  // A valid handle drop was already committed by onconnect. Do not create twice.
  if (state.isValid || handle?.type !== 'source' || handle.id !== ADD_OUTPUT_HANDLE) return null;
  const point = 'changedTouches' in event ? event.changedTouches[0] : event;
  if (!point) return null;
  const target = document.elementFromPoint?.(point.clientX, point.clientY) ?? event.target;
  if (!(target instanceof Element)) return null;
  const node = target.closest<HTMLElement>('.svelte-flow__node');
  if (!node?.dataset.id) return null;
  return connectCanvasHandles({
    source: handle.nodeId,
    sourceHandle: handle.id,
    target: node.dataset.id,
    targetHandle: null,
  });
}
