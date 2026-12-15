<script lang="ts">
  import type { Operation } from '@/types/operations';

  import type { ScenarioNode } from '@/types/scenario';

  let {
    operations,
    summaries,
    nodes,
  }: { operations: Operation[]; summaries: readonly string[]; nodes: readonly ScenarioNode[] } =
    $props();

  function compactId(id: string): string {
    return id.length > 16 ? `${id.slice(0, 4)}…${id.slice(-6)}` : id;
  }

  const idLabels = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const { id } of nodes) {
      const short = compactId(id);
      counts.set(short, (counts.get(short) ?? 0) + 1);
    }
    return new Map(
      nodes.map(({ id }) => [id, counts.get(compactId(id)) === 1 ? compactId(id) : id])
    );
  });

  function sceneTargets(operation: Operation): { label: string; id: string }[] {
    switch (operation.type) {
      case 'node:update':
        return [{ label: 'Scene ID', id: operation.payload.nodeId }];
      case 'output:add':
        return [{ label: 'Parent Scene', id: operation.payload.nodeId }];
      case 'edge:add':
        return [
          { label: 'From Scene', id: operation.payload.edge.source },
          { label: 'To Scene', id: operation.payload.edge.target },
        ];
      default:
        return [];
    }
  }

  function fields(next: object, previous: object = {}) {
    const prior = new Map(Object.entries(previous));
    return Object.entries(next).map(([name, proposed]) => ({
      name,
      proposed,
      current: prior.get(name),
    }));
  }

  // Read the same forward and inverse patches the Builder will apply and undo.
  function affectedFields(operation: Operation) {
    switch (operation.type) {
      case 'node:update': {
        const { data, ...node } = operation.payload.updates;
        const { data: oldData, ...oldNode } = operation.inverse.previousState;
        return [...fields(node, oldNode), ...fields(data ?? {}, oldData)];
      }
      case 'node:add': {
        const { data, ...node } = operation.payload.node;
        return [...fields(node), ...fields(data)];
      }
      case 'output:add':
        return fields(operation.payload.output);
      case 'edge:add':
        return fields(operation.payload.edge);
      default:
        return [];
    }
  }

  function display(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    return JSON.stringify(value, null, 2);
  }
</script>

<section aria-labelledby="reviewed-fields-heading" data-reviewed-fields>
  <h4 id="reviewed-fields-heading" class="text-sm font-semibold text-fg">Changes to review</h4>
  {#each operations as operation, index (operation.id)}
    {@const targets = sceneTargets(operation)}
    <div class="mt-3 border-t border-border pt-3">
      <h5 class="break-words text-sm font-medium text-fg">{summaries[index]}</h5>
      {#if targets.length}
        <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
          {#each targets as target (target.label)}
            <span
              >{target.label}:
              <code title={target.id} class="break-all font-mono"
                >{idLabels.get(target.id) ?? target.id}</code
              ></span
            >
          {/each}
        </div>
      {/if}
      <ul class="mt-2 divide-y divide-border">
        {#each affectedFields(operation) as field (field.name)}
          <li class="py-2">
            <p class="text-xs font-semibold text-fg">
              {field.name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}
            </p>
            <dl class="mt-1 grid gap-2 text-xs sm:grid-cols-2">
              <div class="min-w-0">
                <dt class="text-fg-muted">
                  {field.current == null
                    ? 'Current: not set'
                    : field.current === ''
                      ? 'Current: empty text'
                      : 'Current'}
                </dt>
                <dd class="whitespace-pre-wrap break-words text-fg">{display(field.current)}</dd>
              </div>
              <div class="min-w-0">
                <dt class={field.proposed === null ? 'font-semibold text-fg' : 'text-fg-muted'}>
                  {field.proposed === null
                    ? 'Delete value'
                    : typeof field.proposed === 'string'
                      ? field.proposed === ''
                        ? 'Set empty text'
                        : 'Set text'
                      : 'Set value'}
                </dt>
                <dd class="whitespace-pre-wrap break-words font-medium text-fg">
                  {display(field.proposed)}
                </dd>
              </div>
            </dl>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
</section>
