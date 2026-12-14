import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import type { PlayerConfirmedProjection } from '@/lib/presentation/presenterProtocol';
import { projectPresenterDisplay } from '@/lib/presentation/presenterDisplay';
import ParticipantProjection from './ParticipantProjection.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 8,
    modeStateRevision: 3,
    confirmedCommandId: 4,
    sceneId: 'confirmed-scene',
    sceneMode: 'decision',
    renderedTitle: 'Confirmed response briefing',
    renderedBodyHtml: '<p>Confirmed participant-facing content.</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 42, complete: false },
    affordances: [{ id: 'advance', kind: 'choice', label: 'Advance response', enabled: true }],
    choices: [{ outputId: 'advance', label: 'Advance response', enabled: true }],
    canContinue: false,
    canBack: true,
    presentationEvents: { revision: 3, count: 5, incomplete: false },
    persistence: { status: 'durable', reason: null },
    ...overrides,
  };
}

function displayPresentation() {
  return projectPresenterDisplay({
    v: 1,
    decision: { width: 'narrow', density: 'compact' },
  });
}

function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(ParticipantProjection as never, { target, props });
  mounted.push({ component, target });
  return target;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
});

describe('ParticipantProjection second sink', () => {
  it('strips XSS, active controls, media, attributes, and interactive semantics', () => {
    const target = render({
      projection: projection({
        renderedBodyHtml: `
          <script>globalThis.__projectionXss = true</script>
          <style>.escape { display: none }</style>
          <p id="unsafe" class="escape" style="color:red" data-secret="value"
             role="button" tabindex="0" onclick="globalThis.__projectionXss = true">
            Readable status
          </p>
          <form action="https://evil.example/collect">
            <input name="capture" value="secret">
            <textarea>private draft</textarea>
            <select><option>choice</option></select>
            <button type="submit">Submit</button>
          </form>
          <iframe src="https://evil.example/frame"></iframe>
          <img src="https://evil.example/beacon" onerror="alert(1)">
          <video src="/video.mp4" controls></video>
          <audio src="/audio.mp3" controls></audio>
          <svg onload="alert(1)"><circle></circle></svg>
        `,
      }),
    });
    const body = target.querySelector('.projection-body')!;

    expect(body.textContent).toContain('Readable status');
    expect(body.querySelector('script, style, form, input, textarea, select, button')).toBeNull();
    expect(body.querySelector('iframe, img, video, audio, svg')).toBeNull();
    expect(
      body.querySelector('[id], [style], [data-secret], [role], [tabindex], [onclick]')
    ).toBeNull();
    expect(body.innerHTML.toLowerCase()).not.toContain('evil.example');
    expect(body.innerHTML.toLowerCase()).not.toContain('javascript:');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('neutralizes links and choice anchors into non-interactive readable text', () => {
    const target = render({
      projection: projection({
        renderedBodyHtml: `
          <p>Review <a href="https://example.com" target="_blank">external context</a>.</p>
          <a href="#" class="cy-choice" data-choice-id="advance" role="button" tabindex="0">
            Advance response
          </a>
          <a href="javascript:alert(1)">unsafe destination</a>
        `,
      }),
    });
    const body = target.querySelector('.projection-body')!;

    expect(body.textContent).toContain('external context');
    expect(body.textContent).toContain('Advance response');
    expect(body.textContent).toContain('unsafe destination');
    expect(body.querySelector('a')).toBeNull();
    expect(body.querySelector('[href], [data-choice-id], [tabindex], [role]')).toBeNull();
  });

  it('retains safe prose, lists, quotations, code, and table formatting', () => {
    const target = render({
      projection: projection({
        renderedBodyHtml: `
          <h2>Operational update</h2>
          <p><strong>Priority:</strong> <em>restore service safely</em>.</p>
          <ul><li>Confirm impact</li><li>Coordinate response</li></ul>
          <blockquote>Use independently verified facts.</blockquote>
          <pre><code>status = "contained"</code></pre>
          <table><thead><tr><th>Team</th></tr></thead><tbody><tr><td>Operations</td></tr></tbody></table>
        `,
      }),
    });
    const body = target.querySelector('.projection-body')!;

    expect(body.querySelector('h2')?.textContent).toBe('Operational update');
    expect(body.querySelector('strong')?.textContent).toBe('Priority:');
    expect(body.querySelector('em')?.textContent).toBe('restore service safely');
    expect(body.querySelectorAll('li')).toHaveLength(2);
    expect(body.querySelector('blockquote')?.textContent).toContain('verified facts');
    expect(body.querySelector('pre code')?.textContent).toContain('contained');
    expect(body.querySelector('table td')?.textContent).toBe('Operations');
  });

  it('applies Presenter Display only to the confirmed Decision body', () => {
    const target = render({ projection: projection(), displayPresentation: displayPresentation() });
    const surface = target.querySelector<HTMLElement>(
      '[data-presenter-display-surface="decision-body"]'
    )!;

    expect(surface.dataset).toMatchObject({
      presentationWidth: 'narrow',
      presentationDensity: 'compact',
    });
    expect(surface.style.getPropertyValue('--cy-presentation-track-max')).toBe('34rem');
    expect(target.querySelector('section')?.hasAttribute('style')).toBe(false);
    expect(target.querySelector('header [data-presenter-display-surface]')).toBeNull();
  });

  it('shows precise Slides adapter-unavailable guidance without manufacturing body content', () => {
    const target = render({
      projection: projection({
        sceneMode: 'slides',
        specializedMode: 'slides',
        renderedBodyHtml: null,
        modeAdapter: { mode: 'slides', status: 'unavailable', reason: 'invalid-position' },
        affordances: [],
        choices: [],
        canBack: false,
      }),
    });

    expect(target.textContent).toContain('Slides Presenter controls are unavailable.');
    expect(target.textContent).toContain('confirmed slide position is unavailable');
    expect(target.textContent).toContain('participant slide remains visible');
    expect(target.querySelector('.projection-body')).toBeNull();
  });

  it('renders participant-confirmed Current and Next as media-free semantic previews', () => {
    const inlinePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const target = render({
      displayPresentation: displayPresentation(),
      projection: projection({
        sceneMode: 'slides',
        specializedMode: 'slides',
        renderedBodyHtml: null,
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 0, vertical: 1 },
          ordinal: 2,
          total: 3,
          previous: { horizontal: 0, vertical: 0 },
          next: { horizontal: 1, vertical: 0 },
          currentPreviewHtml: `<h2>RUNTIME READY</h2><img src="${inlinePng}" alt="Resolved status diagram"><img src="https://evil.example/beacon"><video src="blob:video"></video><a href="https://example.com">context</a>`,
          nextPreviewHtml:
            '<p data-secret="next"><strong>Next briefing</strong></p><iframe src="/frame"></iframe><canvas>pixels</canvas><svg><text>vector</text></svg>',
          currentSpeakerNoteHtml: '<p>private current note</p>',
          exit: null,
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
      }),
    });

    expect(target.textContent).toContain('Current slide');
    expect(target.textContent).toContain('Next slide');
    const nextDisclosure = target.querySelector<HTMLDetailsElement>('[data-next-slide-preview]');
    expect(nextDisclosure?.tagName).toBe('DETAILS');
    expect(nextDisclosure?.open).toBe(false);
    expect(nextDisclosure?.querySelector('summary')?.textContent).toContain('H2 / V1');
    expect(target.querySelector('[data-confirmed-slides-previews]')?.classList).not.toContain(
      'lg:grid-cols-2'
    );
    expect(target.querySelector('[data-current-slide-preview]')?.closest('details')).toBeNull();
    expect(target.textContent).toContain('Slide 2 of 3');
    expect(target.textContent).toContain('H1 / V2');
    expect(target.textContent).toContain('H2 / V1');
    const displaySurfaces = target.querySelectorAll<HTMLElement>(
      '[data-presenter-display-surface]'
    );
    expect(displaySurfaces).toHaveLength(2);
    expect([...displaySurfaces].map((surface) => surface.dataset.presenterDisplaySurface)).toEqual([
      'current-slide',
      'next-slide',
    ]);
    expect(
      [...displaySurfaces].every(
        (surface) =>
          surface.dataset.presentationWidth === 'narrow' &&
          surface.dataset.presentationDensity === 'compact'
      )
    ).toBe(true);
    expect(target.querySelector('[data-confirmed-slides-previews]')?.hasAttribute('style')).toBe(
      false
    );
    expect(target.textContent).toContain('RUNTIME READY');
    expect(target.textContent).toContain('Next briefing');
    expect(target.textContent?.match(/\[Image omitted\]/g)).toHaveLength(2);
    expect(target.textContent).toContain('[Video omitted]');
    expect(target.textContent?.match(/\[Embedded content omitted\]/g)).toHaveLength(3);
    expect(target.textContent).not.toContain('private current note');
    expect(
      target.querySelector(
        'img, picture, video, audio, iframe, embed, object, canvas, svg, source, track'
      )
    ).toBeNull();
    expect(target.querySelector('a, [href], [src], [data-secret]')).toBeNull();
    expect(target.innerHTML).not.toMatch(
      /data:image|evil\.example|blob:video|\/frame|pixels|vector/
    );
    expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
      'Current and Next preserve participant-confirmed safe text and formatting. Media is intentionally omitted.'
    );
  });

  it('renders a participant-confirmed note-only Next slide with an honest empty-body message', () => {
    const target = render({
      projection: projection({
        sceneMode: 'slides',
        specializedMode: 'slides',
        renderedBodyHtml: null,
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 0, vertical: 0 },
          ordinal: 1,
          total: 2,
          previous: null,
          next: { horizontal: 0, vertical: 1 },
          currentPreviewHtml: '<h2>Current briefing</h2>',
          nextPreviewHtml: '',
          currentSpeakerNoteHtml: null,
          exit: null,
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
      }),
    });

    const next = target.querySelector('[data-next-slide-preview]');
    expect(next).not.toBeNull();
    expect(next?.textContent).toContain('Next slide');
    expect(next?.textContent).toContain('H1 / V2');
    expect(next?.textContent).toContain('This slide has no visible body content.');
  });

  it('renders title and Complete/In progress semantics without exposing compatibility percentages', () => {
    const inProgress = render({ projection: projection() });
    expect(inProgress.querySelector('h2')?.textContent).toContain('Confirmed response briefing');
    expect(inProgress.textContent).toContain('In progress');
    expect(inProgress.textContent).not.toContain('42%');
    expect(inProgress.querySelector('progress')).toBeNull();
    expect(inProgress.querySelector('[aria-label="Scenario completion"]')).toBeNull();

    const complete = render({
      projection: projection({ completion: { percent: 100, complete: true } }),
    });
    expect(complete.textContent).toContain('Complete');
    expect(complete.textContent).not.toContain('100%');
    expect(complete.querySelector('progress')).toBeNull();
  });

  it('keeps confirmed content visible under pending, connection, and failure indicators', () => {
    const target = render({
      projection: projection(),
      pending: true,
      connection: 'heartbeat-lost',
      failure: 'The last command was rejected.',
    });

    expect(target.textContent).toContain('Confirmed participant-facing content.');
    expect(target.textContent).toContain('Command pending');
    expect(target.textContent).toContain('Participant heartbeat lost');
    expect(target.textContent).toContain('The last command was rejected.');
    expect(target.querySelector('.projection-body')).not.toBeNull();
  });

  it('never renders private/runtime fields, affordance controls, or invalid extended projections', () => {
    const privateToken = 'private-runtime-payload-token';
    const target = render({
      projection: projection({
        affordances: [
          { id: 'advance', kind: 'choice', label: privateToken, enabled: true },
          { id: 'capture', kind: 'input', label: 'Submit private capture', enabled: false },
        ],
        choices: [{ outputId: 'advance', label: privateToken, enabled: true }],
      }),
    });

    expect(target.textContent).toContain('Confirmed participant-facing content.');
    expect(target.textContent).not.toContain(privateToken);
    expect(target.textContent).not.toContain('Submit private capture');
    expect(target.querySelector('button, input, textarea, select')).toBeNull();

    const extended = {
      ...projection(),
      playLog: privateToken,
      variables: { secret: privateToken },
      presenterNotes: privateToken,
      perspectiveContext: privateToken,
      aiGuidance: privateToken,
      supportDocuments: [privateToken],
    } as unknown as PlayerConfirmedProjection;
    const invalid = render({ projection: extended });
    expect(invalid.textContent).toContain('No validated participant projection is available.');
    expect(invalid.textContent).not.toContain(privateToken);
    expect(invalid.textContent).not.toContain('Confirmed participant-facing content.');
  });
});
