/**
 * Risk: “An early return, or a dead handler containing those same strings, would
 * preserve every assertion while deleting the feature.” This test drops a real
 * `.cynario` file and requires the modal to leave its idle chooser for the
 * import gate's observable verdict.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import ImportModal from './ImportModal.svelte';

let cleanup: (() => void) | null = null;

function droppedScenario(): Scenario {
  return {
    id: 'drop-render-fixture',
    version: '2.0',
    startNodeId: 'start',
    meta: {
      title: 'Dropped scenario',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'A scenario delivered through the drop target.',
          outputs: [],
        },
      },
    ],
    edges: [],
  };
}

function mountModal(): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ImportModal as never, { target, props: { open: true } });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function installDataTransferShim(): () => void {
  const originalDataTransfer = Object.getOwnPropertyDescriptor(globalThis, 'DataTransfer');
  const originalFiles = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')!;
  const assignedFiles = new WeakMap<HTMLInputElement, FileList>();

  // jsdom has File/FileList but no DataTransfer constructor. The input shim only
  // supplies that missing browser handoff; the component still performs its real
  // assignment, emits change, reads the File, and runs the production gate.
  Object.defineProperty(HTMLInputElement.prototype, 'files', {
    configurable: true,
    get(this: HTMLInputElement) {
      return assignedFiles.get(this) ?? originalFiles.get?.call(this);
    },
    set(this: HTMLInputElement, files: FileList) {
      assignedFiles.set(this, files);
    },
  });

  class DataTransferShim {
    #files: File[] = [];

    items = {
      add: (file: File) => {
        this.#files = [file];
        return null;
      },
    };

    get files(): FileList {
      return this.#files as unknown as FileList;
    }
  }

  Object.defineProperty(globalThis, 'DataTransfer', {
    configurable: true,
    writable: true,
    value: DataTransferShim,
  });

  return () => {
    Object.defineProperty(HTMLInputElement.prototype, 'files', originalFiles);
    if (originalDataTransfer) {
      Object.defineProperty(globalThis, 'DataTransfer', originalDataTransfer);
    } else {
      delete (globalThis as { DataTransfer?: typeof DataTransfer }).DataTransfer;
    }
  };
}

function eventWithFiles(type: 'dragover' | 'drop', files: File[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: files as unknown as FileList },
  });
  return event;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('dropping a scenario into ImportModal', () => {
  it('advances from the idle chooser to the safety verdict', async () => {
    const restoreDataTransfer = installDataTransferShim();

    try {
      const target = mountModal();
      const dropzone = target.querySelector<HTMLElement>('[data-import-dropzone="true"]');
      expect(dropzone).not.toBeNull();
      const file = new File([JSON.stringify(droppedScenario())], 'dropped-scenario.cynario', {
        type: 'application/json',
      });
      const dragover = eventWithFiles('dragover', [file]);
      dropzone!.dispatchEvent(dragover);
      flushSync();
      expect(dragover.defaultPrevented).toBe(true);

      const drop = eventWithFiles('drop', [file]);
      dropzone!.dispatchEvent(drop);

      await vi.waitFor(() => {
        flushSync();
        expect(target.textContent).toContain('“Dropped scenario” passed the safety check');
      });
      expect(drop.defaultPrevented).toBe(true);
      expect(target.textContent).toContain('Safe to open');
      expect(target.textContent).toContain('Open scenario');
      expect(target.querySelector('[data-import-dropzone="true"]')).toBeNull();
    } finally {
      restoreDataTransfer();
    }
  });
});
