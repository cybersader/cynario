import { describe, expect, it } from 'vitest';
import {
  MARKETPLACE_EVENT_ORDER_LIMIT,
  MARKETPLACE_REQUEST_LIMIT,
  MARKETPLACE_RESPONSE_BODY_LIMIT,
  MarketplaceRequestLifecycleTracker,
  observeMarketplaceResponseBody,
  observeMarketplaceResponseFinished,
  observeMarketplaceRouteFulfill,
} from './marketplaceRequestLifecycle';

function tracker() {
  return new MarketplaceRequestLifecycleTracker<object>('MARKETPLACE_FORK', 'DESKTOP_1280_900');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function settleObservers(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('Marketplace request lifecycle diagnostics', () => {
  it('correlates same-URL requests by object identity', () => {
    const lifecycle = tracker();
    const first = { url: 'https://same.invalid/index.json' };
    const second = { url: 'https://same.invalid/index.json' };

    lifecycle.markStage('NAVIGATE');
    expect(lifecycle.recordRequest(first, 'MARKETPLACE_DOCUMENT')).toBe(true);
    expect(lifecycle.recordRequest(second, 'MARKETPLACE_DOCUMENT')).toBe(true);
    expect(lifecycle.recordResponse(first, 'MARKETPLACE_DOCUMENT', 'SUCCESS')).toBe(true);

    const snapshot = lifecycle.freeze();
    expect(snapshot.rows).toHaveLength(2);
    expect(snapshot.rows[0].response).toBe('SUCCESS');
    expect(snapshot.rows[1].response).toBe('NONE');
  });

  it('preserves response and transport-finish ordering before failure', () => {
    const lifecycle = tracker();
    const request = {};

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    lifecycle.recordResponse(request, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    lifecycle.snapshotAtFork();
    lifecycle.markStage('BUILDER');
    lifecycle.recordTransportFinished(request, 'BUILDER_DOCUMENT');
    lifecycle.recordFailure(request, 'BUILDER_DOCUMENT', 'ABORTED');
    lifecycle.markStage('CHECK');

    expect(lifecycle.freeze().rows[0]).toMatchObject({
      forkState: 'STARTED_AT_FORK',
      response: 'SUCCESS',
      responseDocument: 'MARKETPLACE_DOCUMENT',
      transportFinished: true,
      transportFinishedDocument: 'BUILDER_DOCUMENT',
      failure: 'ABORTED',
      failureDocument: 'BUILDER_DOCUMENT',
      responseBeforeFailure: true,
      transportFinishedBeforeFailure: true,
    });
  });

  it('distinguishes requests present at Fork from later initiation', () => {
    const lifecycle = tracker();
    const existing = {};
    const later = {};

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(existing, 'MARKETPLACE_DOCUMENT');
    lifecycle.snapshotAtFork();
    lifecycle.recordRequest(later, 'MARKETPLACE_DOCUMENT');

    expect(lifecycle.freeze().rows.map((row) => row.forkState)).toEqual([
      'STARTED_AT_FORK',
      'NOT_STARTED_AT_FORK',
    ]);
  });

  it('caps retained request objects at eight', () => {
    const lifecycle = tracker();
    const requests = Array.from({ length: MARKETPLACE_REQUEST_LIMIT + 1 }, () => ({}));

    lifecycle.markStage('NAVIGATE');
    for (const request of requests) lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');

    const snapshot = lifecycle.freeze();
    expect(snapshot.rows).toHaveLength(MARKETPLACE_REQUEST_LIMIT);
    expect(snapshot.requestOverflow).toBe(true);
    expect(snapshot.evidenceIncomplete).toBe(true);
  });

  it('caps event ordering at 128 increments', () => {
    const lifecycle = tracker();
    const request = {};

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    for (let index = 0; index < MARKETPLACE_EVENT_ORDER_LIMIT - 2; index += 1)
      lifecycle.recordResponse(request, 'MARKETPLACE_DOCUMENT', 'SUCCESS');

    expect(lifecycle.freeze()).toMatchObject({
      eventOrder: MARKETPLACE_EVENT_ORDER_LIMIT,
      eventOrderOverflow: false,
      invalid: true,
      evidenceIncomplete: true,
    });

    const overflowLifecycle = tracker();
    const overflowRequest = {};
    overflowLifecycle.markStage('NAVIGATE');
    overflowLifecycle.recordRequest(overflowRequest, 'MARKETPLACE_DOCUMENT');
    for (let index = 0; index < MARKETPLACE_EVENT_ORDER_LIMIT - 1; index += 1)
      overflowLifecycle.recordResponse(overflowRequest, 'MARKETPLACE_DOCUMENT', 'SUCCESS');

    expect(overflowLifecycle.freeze()).toMatchObject({
      eventOrder: MARKETPLACE_EVENT_ORDER_LIMIT,
      eventOrderOverflow: true,
      evidenceIncomplete: true,
    });
  });

  it('freezes immutable output without serializing secret-bearing request objects', () => {
    const lifecycle = tracker();
    const request = {
      authorization: 'Bearer should-never-serialize',
      payload: 'owner-record-should-never-serialize',
      toJSON(): never {
        throw new Error('request object serialization attempted');
      },
    };

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    const snapshot = lifecycle.freeze();
    const serialized = JSON.stringify(snapshot);

    expect(serialized).not.toContain('Bearer');
    expect(serialized).not.toContain('owner-record');
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.rows)).toBe(true);
    expect(Object.isFrozen(snapshot.rows[0])).toBe(true);

    const before = JSON.stringify(snapshot);
    lifecycle.recordFailure(request, 'BUILDER_DOCUMENT', 'OTHER');
    lifecycle.markStage('CHECK');
    lifecycle.releaseReferences();
    expect(lifecycle.freeze()).toBe(snapshot);
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it('correlates route fulfillment to the admitted Request without admitting duplicates', async () => {
    const lifecycle = tracker();
    const request = {};
    const unknown = {};
    let fulfillCalls = 0;

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    await observeMarketplaceRouteFulfill(
      lifecycle,
      request,
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        fulfillCalls += 1;
        return Promise.resolve();
      }
    );
    await observeMarketplaceRouteFulfill(
      lifecycle,
      unknown,
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        fulfillCalls += 1;
        return Promise.resolve();
      }
    );
    await observeMarketplaceRouteFulfill(
      lifecycle,
      request,
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        fulfillCalls += 1;
        return Promise.resolve();
      }
    );
    await settleObservers();

    const snapshot = lifecycle.freeze();
    expect(fulfillCalls).toBe(3);
    expect(snapshot.rows).toHaveLength(1);
    expect(snapshot.rows[0]).toMatchObject({
      routeFulfill: 'RESOLVED',
      routeFulfillStartedDocument: 'MARKETPLACE_DOCUMENT',
      routeFulfillSettlementDocument: 'MARKETPLACE_DOCUMENT',
    });
    expect(snapshot.invalidFlags.duplicateRouteFulfillStart).toBe(true);
    expect(snapshot.evidenceIncomplete).toBe(true);
  });

  it('reports pending route fulfillment at freeze and ignores its late settlement', async () => {
    const lifecycle = tracker();
    const request = {};
    const pending = deferred<void>();

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    const completion = observeMarketplaceRouteFulfill(
      lifecycle,
      request,
      () => 'MARKETPLACE_DOCUMENT',
      () => pending.promise
    );
    const snapshot = lifecycle.freeze();
    const before = JSON.stringify(snapshot);
    expect(snapshot.rows[0].routeFulfill).toBe('PENDING_AT_FREEZE');

    pending.resolve();
    await completion;
    await settleObservers();
    expect(lifecycle.freeze()).toBe(snapshot);
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it('classifies rejected route fulfillment without retaining its error', async () => {
    const lifecycle = tracker();
    const request = {};

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    await expect(
      observeMarketplaceRouteFulfill(
        lifecycle,
        request,
        () => 'MARKETPLACE_DOCUMENT',
        () => Promise.reject(new Error('fulfill-rejection-must-not-serialize'))
      )
    ).rejects.toThrow('fulfill-rejection-must-not-serialize');
    await settleObservers();

    const snapshot = lifecycle.freeze();
    expect(snapshot.rows[0].routeFulfill).toBe('REJECTED');
    expect(JSON.stringify(snapshot)).not.toContain('must-not-serialize');
  });

  it('records finite frame and response-header metadata including missing values', () => {
    const lifecycle = tracker();
    const observed = {};
    const absent = {};

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(observed, 'MARKETPLACE_DOCUMENT');
    lifecycle.recordRequest(absent, 'MARKETPLACE_DOCUMENT');
    lifecycle.recordResponse(observed, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    lifecycle.recordResponse(absent, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    lifecycle.recordResponseMetadata(observed, 'MARKETPLACE_DOCUMENT', {
      frameOwnership: 'OTHER_FRAME',
      jsonContentType: 'MISMATCH',
      fixtureContentLength: 'MISSING',
      corsOrigin: 'MATCH',
    });

    expect(lifecycle.freeze().rows).toMatchObject([
      {
        responseFrameOwnership: 'OTHER_FRAME',
        responseJsonContentType: 'MISMATCH',
        responseFixtureContentLength: 'MISSING',
        responseCorsOrigin: 'MATCH',
      },
      {
        responseFrameOwnership: 'NOT_OBSERVED',
        responseJsonContentType: 'NOT_OBSERVED',
        responseFixtureContentLength: 'NOT_OBSERVED',
        responseCorsOrigin: 'NOT_OBSERVED',
      },
    ]);
  });

  it('distinguishes response.finished null, Error value, and Promise rejection', async () => {
    const lifecycle = tracker();
    const requests = [{}, {}, {}];
    let calls = 0;

    lifecycle.markStage('NAVIGATE');
    for (const request of requests) {
      lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
      lifecycle.recordResponse(request, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    }
    observeMarketplaceResponseFinished(
      lifecycle,
      requests[0],
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        calls += 1;
        return Promise.resolve(null);
      }
    );
    observeMarketplaceResponseFinished(
      lifecycle,
      requests[1],
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        calls += 1;
        return Promise.resolve(new Error('finished-error-must-not-serialize'));
      }
    );
    observeMarketplaceResponseFinished(
      lifecycle,
      requests[2],
      () => 'MARKETPLACE_DOCUMENT',
      () => {
        calls += 1;
        return Promise.reject(new Error('finished-rejection-must-not-serialize'));
      }
    );
    await settleObservers();

    const snapshot = lifecycle.freeze();
    expect(calls).toBe(3);
    expect(snapshot.rows.map((row) => row.responseFinished)).toEqual([
      'RESOLVED_NULL',
      'RESOLVED_ERROR',
      'REJECTED',
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('must-not-serialize');
  });

  it('reports pending response.finished at freeze and ignores its late resolution', async () => {
    const lifecycle = tracker();
    const request = {};
    const pending = deferred<null | Error>();

    lifecycle.markStage('NAVIGATE');
    lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
    lifecycle.recordResponse(request, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    observeMarketplaceResponseFinished(
      lifecycle,
      request,
      () => 'MARKETPLACE_DOCUMENT',
      () => pending.promise
    );
    const snapshot = lifecycle.freeze();
    const before = JSON.stringify(snapshot);
    expect(snapshot.rows[0].responseFinished).toBe('PENDING_AT_FREEZE');

    pending.resolve(null);
    await settleObservers();
    expect(lifecycle.freeze()).toBe(snapshot);
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it('classifies body match, mismatch, oversize, rejection, and pending-at-freeze', async () => {
    const lifecycle = tracker();
    const requests = [{}, {}, {}, {}, {}];
    const expected = new Uint8Array([1, 2, 3]);
    const pending = deferred<Uint8Array>();
    let calls = 0;

    lifecycle.markStage('NAVIGATE');
    for (const request of requests) {
      lifecycle.recordRequest(request, 'MARKETPLACE_DOCUMENT');
      lifecycle.recordResponse(request, 'MARKETPLACE_DOCUMENT', 'SUCCESS');
    }
    const bodies: Array<() => Promise<Uint8Array>> = [
      () => Promise.resolve(new Uint8Array([1, 2, 3])),
      () => Promise.resolve(new Uint8Array([1, 2, 4])),
      () => Promise.resolve(new Uint8Array(MARKETPLACE_RESPONSE_BODY_LIMIT + 1)),
      () => Promise.reject(new Error('body-rejection-must-not-serialize')),
      () => pending.promise,
    ];
    for (let index = 0; index < requests.length; index += 1) {
      expect(
        observeMarketplaceResponseBody(
          lifecycle,
          requests[index],
          () => 'MARKETPLACE_DOCUMENT',
          expected,
          () => {
            calls += 1;
            return bodies[index]();
          }
        )
      ).toBe(true);
    }
    let unknownCalls = 0;
    expect(
      observeMarketplaceResponseBody(
        lifecycle,
        {},
        () => 'MARKETPLACE_DOCUMENT',
        expected,
        () => {
          unknownCalls += 1;
          return Promise.resolve(expected);
        }
      )
    ).toBe(false);
    await settleObservers();

    const snapshot = lifecycle.freeze();
    const before = JSON.stringify(snapshot);
    expect(calls).toBe(5);
    expect(unknownCalls).toBe(0);
    expect(snapshot.rows.map((row) => row.responseBody)).toEqual([
      'MATCH',
      'MISMATCH',
      'OVERSIZE',
      'REJECTED',
      'PENDING_AT_FREEZE',
    ]);
    expect(before).not.toContain('must-not-serialize');

    pending.resolve(expected);
    await settleObservers();
    expect(lifecycle.freeze()).toBe(snapshot);
    expect(JSON.stringify(snapshot)).toBe(before);
  });
});
