// Supports the current bounded consumer: its first default reader on the original body.
// Clone, tee, text, json, arrayBuffer, pipeTo and BYOB consumption are deliberately not
// certified. Extend the oracle if the product adopts them. This test harness is not
// a trust boundary against hostile page script.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { BrowserContext, Frame, Page, Request } from 'playwright';
import type { ResponsePurpose } from '../src/lib/http/validatedResponse.ts';

import { observeFixtureBodies, type ProbeWindow } from './csp-response-observer.ts';

// A test-only bound on the wire witness, independent of all product limits.
const MAX_FIXTURE_BYTES = 64 * 1024;
const HEADER = 'x-cynario-fixture-attempt';
interface Attempt {
  frame: Frame;
  generation: number;
  purpose: ResponsePurpose;
  digest: string;
  received: boolean;
  validated: boolean;
  interrupted: boolean;
  terminal: 'pending' | 'finished' | 'aborted' | 'failed';
}

/** Each tagged fixture is a positive obligation, even if the transport reports success.
 * The nonce joins the actual JS Response to the exact Playwright Request. No URL,
 * UI state, other attempt, or successful rerun can discharge that obligation. */
export async function installResponseProofs(context: BrowserContext) {
  const generations = new WeakMap<Frame, number>();
  const starts = new WeakMap<Request, number>();
  const attempts = new Map<string, Attempt>();
  const issued = new WeakMap<Request, Attempt>();
  const generation = (frame: Frame) => generations.get(frame) ?? 0;
  const advance = (frame: Frame) => generations.set(frame, generation(frame) + 1);
  const current = (a: Attempt) => generation(a.frame) === a.generation && !a.frame.isDetached();
  // Playwright's framenavigated also fires on history.replaceState in Builder. Use
  // the actual document lifecycle (including BFCache), not URL/path equality.
  await context.exposeBinding('__cspDocumentBoundary', ({ frame }) => {
    advance(frame);
  });
  context.on('request', (request) => {
    if (request.serviceWorker()) return;
    // A navigation can interrupt an existing fetch before the replacement commits.
    // Initial popup navigations need not have an associated Frame yet.
    let frame: Frame;
    try {
      frame = request.frame();
    } catch {
      return;
    }
    if (request.isNavigationRequest()) advance(frame);
    starts.set(request, generation(frame));
  });
  context.on('response', (response) => {
    const id = response.headers()[HEADER];
    const a = issued.get(response.request());
    if (a) a.received = attempts.get(id) === a && current(a) && response.status() === 200;
  });
  for (const event of ['requestfailed', 'requestfinished'] as const) {
    context.on(event, (request) => {
      const a = issued.get(request);
      if (!a) return;
      if (!current(a)) a.interrupted = true;
      a.terminal =
        event === 'requestfinished'
          ? 'finished'
          : request.failure()?.errorText === 'net::ERR_ABORTED'
            ? 'aborted'
            : 'failed';
    });
  }
  const checking = new Set<Promise<void>>();
  await context.exposeBinding('__cspJsonProof', ({ frame }, id: string) => {
    const a = attempts.get(id);
    if (!a) return;
    if (frame !== a.frame || !current(a)) {
      a.interrupted = true;
      return;
    }
    // The binding is only a notification. Never accept a purpose, digest or EOF
    // supplied as binding arguments, even from the correct frame with the real ID.
    const check = frame
      .evaluate((id) => (window as unknown as ProbeWindow).__cspReadWitness(id), id)
      .then(
        (witness) => {
          if (!current(a) || a.validated || witness !== `${a.purpose}:${a.digest}`)
            a.interrupted = true;
          else a.validated = true;
        },
        () => {
          a.interrupted = true;
        }
      );
    checking.add(check);
    return check.finally(() => checking.delete(check));
  });
  await context.addInitScript(observeFixtureBodies, {
    header: HEADER,
    key: 'cynario.validatedResponse',
    maxBytes: MAX_FIXTURE_BYTES,
  });
  return {
    headers(
      request: Request,
      purpose: ResponsePurpose,
      body: string | Buffer,
      id: string = randomUUID()
    ): Record<string, string> {
      if (
        request.method() !== 'GET' ||
        request.resourceType() !== 'fetch' ||
        request.serviceWorker()
      )
        return {};
      const frame = request.frame();
      if (frame !== frame.page().mainFrame()) return {};
      assert.ok(
        Buffer.byteLength(body) <= MAX_FIXTURE_BYTES,
        'tagged fixture exceeds evidence limit'
      );
      assert.ok(!attempts.has(id), 'duplicate fixture nonce');
      const a: Attempt = {
        frame,
        generation: starts.get(request) ?? -1,
        purpose,
        digest: createHash('sha256').update(body).digest('hex'),
        received: false,
        validated: false,
        interrupted: false,
        terminal: 'pending',
      };
      assert.ok(!issued.has(request), 'duplicate fixture issue');
      issued.set(request, a);
      attempts.set(id, a);
      return { [HEADER]: id, 'access-control-expose-headers': HEADER };
    },
    ownsAbort(request: Request) {
      return issued.has(request) && request.failure()?.errorText === 'net::ERR_ABORTED';
    },
    async assertComplete() {
      await Promise.all(checking);
      for (const a of attempts.values())
        assert.ok(
          a.received &&
            a.validated &&
            !a.interrupted &&
            (a.terminal === 'finished' || a.terminal === 'aborted'),
          `unproven ${a.purpose} fixture: status200=${a.received} validated=${a.validated} interrupted=${a.interrupted} transport=${a.terminal}`
        );
    },
  };
}
export type ResponseProofs = Awaited<ReturnType<typeof installResponseProofs>>;

export async function requireOnlineFreshness(page: Page) {
  assert.ok(
    await page.evaluate(() => navigator.onLine),
    'offline environment: online freshness case not exercised'
  );
}
