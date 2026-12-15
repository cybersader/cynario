<script lang="ts">
  import {
    basisLine,
    hashLine,
    signatureLine,
    type EntryProvenance,
  } from '@/lib/marketplaceProvenance';
  import { shortHash } from '@/lib/marketplace';
  import { ICON } from './icons';

  let {
    provenance,
    entryHash,
    entrySig,
  }: {
    provenance: EntryProvenance;
    entryHash?: string;
    entrySig?: string;
  } = $props();

  const summary = $derived.by(() => {
    if (provenance.basis === 'official') return 'File check: built-in example';
    if (provenance.hash.checked && provenance.signature.checked)
      return 'File check: fingerprint and signature matched';
    if (provenance.hash.checked) return 'File check: fingerprint matched';
    if (provenance.signature.checked) return 'File check: signature matched';
    if (provenance.basis === 'unresolved') return 'File check: not run';
    return 'File check: no separate check';
  });
</script>

<details class="group" data-provenance-basis={provenance.basis}>
  <summary
    class="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-sm text-sm text-fg-muted hover:text-fg focus-visible:outline-accent-mark [&::-webkit-details-marker]:hidden"
  >
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      class="h-3.5 w-3.5 group-open:rotate-90"><g>{@html ICON.chevronRight}</g></svg
    >
    {summary}
  </summary>
  <div class="max-w-prose space-y-2 pb-3 text-xs leading-relaxed text-fg-muted">
    {#if provenance.basis === 'official'}
      <p>
        This example comes with Cynario. There is no separate file fingerprint or publisher
        signature. Cynario checks the contents before opening a new copy.
      </p>
    {:else}
      <p>{basisLine(provenance)}</p>
      <p>
        <strong>File fingerprint:</strong>
        {hashLine(provenance)}
        {#if provenance.hash.declared && entryHash}<code>SHA-256: {shortHash(entryHash)}</code>{/if}
      </p>
      <p>
        {signatureLine(provenance)}
        {#if provenance.signature.declared && entrySig}<code>Ed25519: {shortHash(entrySig)}</code
          >{/if}
      </p>
      <p>
        A matching fingerprint means the file matches the one in the listing. A matching signature
        means the file was signed with the key this source uses. Neither check verifies the listing
        or who controls the key.
      </p>
    {/if}
  </div>
</details>
