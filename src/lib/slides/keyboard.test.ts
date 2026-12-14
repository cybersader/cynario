import { afterEach, describe, expect, it, vi } from 'vitest';
import source from './frameKeyboard.js?raw';
import { slidesKeyboardAction } from './keyboard';

function key(
  target: EventTarget,
  init: KeyboardEventInit & { key: string },
  pageShortcut = true
): ReturnType<typeof slidesKeyboardAction> {
  let action: ReturnType<typeof slidesKeyboardAction> = null;
  const listener = (event: Event) => {
    action = slidesKeyboardAction(event as KeyboardEvent, pageShortcut);
  };
  window.addEventListener('keydown', listener);
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  window.removeEventListener('keydown', listener);
  return action;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('page Space shortcuts', () => {
  it('maps Space and Shift+Space on the page body to linear next and previous', () => {
    expect(key(document.body, { key: ' ' })).toBe('next');
    expect(key(document.body, { key: ' ', shiftKey: true })).toBe('previous');
    expect(key(document.body, { key: 'ArrowRight' })).toBe('right');
  });

  it('leaves Space to focused buttons, links, choices, fields and editable text', () => {
    document.body.innerHTML = `
      <div data-slides-navigation><button id="nav">Next</button></div>
      <button data-slide-select id="choice">Choice</button>
      <a href="#x" id="link">Link</a>
      <input id="field">
      <textarea id="area"></textarea>
      <div contenteditable="true" id="edit"><span id="inner">t</span></div>
      <div inert><div tabindex="0" id="inert">x</div></div>
      <div tabindex="0" id="region">region</div>`;
    for (const id of ['nav', 'choice', 'link', 'field', 'area', 'edit', 'inner', 'inert', 'region'])
      expect(key(document.getElementById(id)!, { key: ' ' }), id).toBeNull();
    // Arrows keep working from the trusted navigation buttons.
    expect(key(document.getElementById('nav')!, { key: 'ArrowLeft' })).toBe('left');
  });

  it('ignores other modifiers, key repeat and IME composition', () => {
    for (const init of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { repeat: true },
      { isComposing: true },
      { shiftKey: true, ctrlKey: true },
    ])
      expect(key(document.body, { key: ' ', ...init }), JSON.stringify(init)).toBeNull();
  });

  it('maps presentation-software and clicker keys to linear next and previous', () => {
    for (const k of ['PageDown', 'Enter', 'n', 'N'])
      expect(key(document.body, { key: k }), k).toBe('next');
    for (const k of ['PageUp', 'Backspace', 'p', 'P'])
      expect(key(document.body, { key: k }), k).toBe('previous');
    expect(key(document.body, { key: 'PageDown', shiftKey: true })).toBeNull();
    expect(key(document.body, { key: 'Escape' })).toBeNull();
  });

  it('keeps Enter and Backspace on focused controls but lets clicker keys through nav buttons', () => {
    document.body.innerHTML = `
      <div data-slides-navigation><button id="nav">Next</button></div>
      <button data-slide-key-target id="exit">Finish</button>
      <input id="field">`;
    for (const id of ['nav', 'exit', 'field']) {
      expect(key(document.getElementById(id)!, { key: 'Enter' }), id).toBeNull();
      expect(key(document.getElementById(id)!, { key: 'Backspace' }), id).toBeNull();
    }
    expect(key(document.getElementById('nav')!, { key: 'PageDown' })).toBe('next');
    expect(key(document.getElementById('nav')!, { key: 'PageUp' })).toBe('previous');
    expect(key(document.getElementById('field')!, { key: 'PageDown' })).toBeNull();
    expect(key(document.getElementById('field')!, { key: 'n' })).toBeNull();
  });

  it('stays quiet while a slide overlay is open', () => {
    document.body.innerHTML = '<details data-slide-shortcuts open><summary>x</summary></details>';
    expect(key(document.body, { key: ' ' })).toBeNull();
  });
});

// The frame script runs in the opaque slide document. Execute the shipped source
// against a minimal stand-in so its forwarding rules are pinned.
describe('slide frame key forwarding', () => {
  function boot(geometry: { scrollHeight?: number; clientHeight?: number; scrollTop?: number }) {
    document.body.innerHTML =
      '<div class="reveal"><div class="slides"><section><div data-slide-scroll tabindex="0"><a href="#">link</a></div></section></div></div>';
    const reader = document.querySelector<HTMLElement>('[data-slide-scroll]')!;
    const metrics = { scrollHeight: 300, clientHeight: 300, scrollTop: 0, ...geometry };
    for (const [name, value] of Object.entries(metrics))
      Object.defineProperty(reader, name, { configurable: true, writable: true, value });
    Object.defineProperty(reader, 'scrollWidth', { configurable: true, value: 100 });
    Object.defineProperty(reader, 'clientWidth', { configurable: true, value: 100 });
    reader.scrollBy = vi.fn() as never;
    const script = Object.assign(document.createElement('script'), {
      src: 'https://app.example/runtime/slides-frame-keys.js',
    });
    script.dataset.slideKeys = 'tok';
    let handler: ((event: unknown) => void) | undefined;
    const fakeWindow = {
      addEventListener: (_: string, h: (event: unknown) => void) => (handler = h),
      getSelection: () => ({ isCollapsed: true }),
    };
    const parent = { postMessage: vi.fn() };
    const fakeDocument = {
      currentScript: script,
      body: document.body,
      documentElement: document.documentElement,
      querySelector: (s: string) => document.querySelector(s),
    };
    new Function('document', 'window', 'parent', 'URL', source)(
      fakeDocument,
      fakeWindow,
      parent,
      URL
    );
    const press = (init: Record<string, unknown>) => {
      const event = {
        isTrusted: true,
        defaultPrevented: false,
        repeat: false,
        isComposing: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        target: document.body,
        preventDefault: vi.fn(),
        ...init,
      };
      handler!(event);
      return event;
    };
    return { reader, parent, press };
  }

  it('forwards Space and Shift+Space from a non-scrolling slide with the host token', () => {
    const { parent, press } = boot({});
    expect(press({ key: ' ' }).preventDefault).toHaveBeenCalled();
    press({ key: ' ', shiftKey: true });
    expect(parent.postMessage.mock.calls).toEqual([
      [{ type: 'cynario:slide-arrow', key: 'Space', token: 'tok' }, 'https://app.example'],
      [{ type: 'cynario:slide-arrow', key: 'Shift+Space', token: 'tok' }, 'https://app.example'],
    ]);
  });

  it('scrolls a long slide with Space and advances only once it reaches the end', () => {
    const { reader, parent, press } = boot({ scrollHeight: 900, clientHeight: 300 });
    press({ key: ' ' });
    expect(reader.scrollBy).toHaveBeenCalled();
    // From the reader itself the browser scrolls natively.
    const native = press({ key: ' ', target: reader });
    expect(native.preventDefault).not.toHaveBeenCalled();
    expect(parent.postMessage).not.toHaveBeenCalled();
    // At the top, Shift+Space can go back; at the end, Space goes on.
    press({ key: ' ', shiftKey: true });
    reader.scrollTop = 600;
    press({ key: ' ' });
    expect(parent.postMessage.mock.calls.map(([m]) => m.key)).toEqual(['Shift+Space', 'Space']);
  });

  it('leaves Space on links and ignores modifiers, repeat and composition', () => {
    const { parent, press } = boot({});
    press({ key: ' ', target: document.querySelector('a') });
    for (const init of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { repeat: true },
      { isComposing: true },
      { isTrusted: false },
    ])
      press({ key: ' ', ...init });
    press({ key: 'Enter', target: document.querySelector('a') });
    press({ key: 'PageDown', target: document.querySelector('a') });
    press({ key: 'ArrowRight', shiftKey: true });
    press({ key: 'PageDown', shiftKey: true });
    press({ key: 'Escape' });
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('forwards clicker and presentation-software keys', () => {
    const { parent, press } = boot({});
    for (const k of ['PageDown', 'PageUp', 'Enter', 'Backspace', 'n', 'N', 'p', 'P'])
      expect(press({ key: k }).preventDefault, k).toHaveBeenCalled();
    expect(parent.postMessage.mock.calls.map(([m]) => m.key)).toEqual([
      'PageDown',
      'PageUp',
      'Enter',
      'Backspace',
      'n',
      'n',
      'p',
      'p',
    ]);
  });

  it('scrolls a long slide with Page Down and advances only once it reaches the end', () => {
    const { reader, parent, press } = boot({ scrollHeight: 900, clientHeight: 300 });
    press({ key: 'PageDown' });
    expect(reader.scrollBy).toHaveBeenCalledWith({ top: 255 });
    expect(parent.postMessage).not.toHaveBeenCalled();
    press({ key: 'PageUp' });
    reader.scrollTop = 600;
    press({ key: 'PageDown' });
    expect(parent.postMessage.mock.calls.map(([m]) => m.key)).toEqual(['PageUp', 'PageDown']);
  });
});
