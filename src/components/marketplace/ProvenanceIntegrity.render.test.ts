import { describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import { deriveEntryProvenance } from '@/lib/marketplaceProvenance';
import ProvenanceIntegrity from './ProvenanceIntegrity.svelte';

describe('file check disclosure', () => {
  it.each([
    [false, true, true, 'File check: not run'],
    [true, true, true, 'File check: fingerprint and signature matched'],
    [true, true, false, 'File check: fingerprint matched'],
    [true, false, true, 'File check: signature matched'],
    [true, false, false, 'File check: no separate check'],
  ] as const)(
    'reports only checks performed (%s, hash %s, pinned key %s)',
    async (resolved, hash, key, summary) => {
      const entry = {
        source: 'field',
        id: 'one',
        title: 'One',
        tags: [],
        contentUrl: './one.json',
        hash: hash ? 'ab'.repeat(32) : undefined,
        sig: 'declared',
      };
      const provenance = deriveEntryProvenance(
        entry,
        { id: 'field', name: 'Field', trust: 'community', publicKey: key ? 'key' : undefined },
        resolved
      );
      const target = document.createElement('div');
      const component = mount(ProvenanceIntegrity as never, {
        target,
        props: { provenance, entryHash: entry.hash, entrySig: entry.sig },
      });
      try {
        const details = target.querySelector('details')!;
        expect(details.open).toBe(false);
        expect(details.querySelector('summary')?.textContent?.trim()).toBe(summary);
        expect(details.querySelectorAll('details')).toHaveLength(0);
      } finally {
        await unmount(component);
      }
    }
  );
});
