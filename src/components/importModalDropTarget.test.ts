/**
 * Retired 2026-08-19 — every case here read `ImportModal.svelte` as text and
 * checked for `ondrop={handleDrop}`, `fileInput.files = transfer.files;` and
 * `dispatchEvent(new Event('change'))`. All four passed for the entire period
 * during which drag-and-drop import was BROKEN in production: the synthetic
 * `change` event did not bubble, Svelte delegates `onchange`, and the dropped
 * file never reached the import path.
 *
 * That is the strongest argument in this repo against asserting on source text.
 * Replaced by `importModalDrop.render.test.ts`, which drops a real file and
 * requires the modal to reach its verdict.
 */
import { describe, it, expect } from 'vitest';

describe('ImportModal drop target', () => {
  it('is covered by importModalDrop.render.test.ts', () => {
    // Deliberately trivial: this file exists to explain the removal, and to
    // stop the old assertions being resurrected from git history.
    expect(true).toBe(true);
  });
});
