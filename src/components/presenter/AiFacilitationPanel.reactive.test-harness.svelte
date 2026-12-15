<script module lang="ts">
  import type { Scenario } from '@/types/scenario';
  import type { ConfirmProtectedTransfer } from '@/lib/protectedTransferPolicy';
  import type { FacilitationRunCoordinate } from '@/lib/presentation/facilitationContracts';
  import type { captureFacilitationRunContext } from '@/lib/presentation/facilitationRunContext';
  import type { resolveFacilitationRunCoordinate } from '@/lib/presentation/facilitationLineage';
  import type { PresentationEventLog } from '@/lib/presentation/presentationEventLog';
  import type { PresenterStorageLike } from '@/lib/presentation/presentationCurrent';
  import type { PlayerConfirmedProjection } from '@/lib/presentation/presenterProtocol';

  export interface ReactiveParentProps {
    open: boolean;
    scenario: Scenario | null;
    coordinate: FacilitationRunCoordinate | null;
    projection: PlayerConfirmedProjection | null;
    eventLog: PresentationEventLog | null;
    ready: boolean;
    storage: PresenterStorageLike | null;
    onclose: () => void;
    now?: () => string;
    copyText?: (text: string) => boolean | Promise<boolean>;
    confirmProtected?: ConfirmProtectedTransfer;
    captureContext?: typeof captureFacilitationRunContext;
    resolveCoordinate?: typeof resolveFacilitationRunCoordinate;
  }

  export interface ReactiveParentExports {
    currentScenario(): Scenario | null;
  }
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import AiFacilitationPanel from './AiFacilitationPanel.svelte';

  let { scenario: initialScenario, ...panelProps }: ReactiveParentProps = $props();
  let scenario = $state(untrack(() => initialScenario));
  let prepared = $state(false);

  export function currentScenario(): Scenario | null {
    return scenario;
  }
</script>

<AiFacilitationPanel
  {...panelProps}
  {scenario}
  ready={panelProps.ready && !prepared}
  transferReady={panelProps.ready}
  onPreparedChange={(value) => (prepared = value)}
/>
