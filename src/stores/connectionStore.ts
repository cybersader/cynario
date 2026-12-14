/**
 * Connection state store for click-to-connect mode
 * Tracks which output is currently selected for connection
 */

import { writable, get } from 'svelte/store';

interface ConnectionState {
  isConnecting: boolean;
  sourceNodeId: string | null;
  sourceOutputId: string | null;
  sourceOutputLabel: string | null;
}

const initialState: ConnectionState = {
  isConnecting: false,
  sourceNodeId: null,
  sourceOutputId: null,
  sourceOutputLabel: null,
};

const connectionState = writable<ConnectionState>(initialState);

export { connectionState };

// Start a connection from an output
export function startConnection(nodeId: string, outputId: string, label: string): void {
  connectionState.set({
    isConnecting: true,
    sourceNodeId: nodeId,
    sourceOutputId: outputId,
    sourceOutputLabel: label,
  });
}

// Cancel the current connection
export function cancelConnection(): void {
  connectionState.set(initialState);
}

// Get current connection state
export function getConnectionState(): ConnectionState {
  return get(connectionState);
}

// Check if currently connecting
export function isConnecting(): boolean {
  return get(connectionState).isConnecting;
}

/**
 * Is `targetNodeId` a legal TARGET for the armed connection? (review repair,
 * 2026-08-10) The retired drag modes enforced target legality structurally —
 * the start node had no target handle — but the sole click path only blocked
 * self-targeting, so other→start was reproducible in a real mount. The click
 * handler consults THIS decision so the rule is testable without a canvas:
 * never the connection's own source, and never the scenario's entry Scene.
 */
export function isValidConnectionTarget(
  state: ConnectionState,
  targetNodeId: string,
  entrySceneId: string | undefined
): boolean {
  if (!state.isConnecting || !state.sourceNodeId) return false;
  if (targetNodeId === state.sourceNodeId) return false;
  if (entrySceneId !== undefined && targetNodeId === entrySceneId) return false;
  return true;
}
