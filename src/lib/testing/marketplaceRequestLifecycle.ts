export const MARKETPLACE_REQUEST_LIMIT = 8;
export const MARKETPLACE_EVENT_ORDER_LIMIT = 128;
export const MARKETPLACE_RESPONSE_BODY_LIMIT = 64 * 1024;

export type MarketplaceLifecycleCase = 'MARKETPLACE_FORK';
export type MarketplaceLifecycleViewport = 'DESKTOP_1280_900' | 'MOBILE_390_844';
export type MarketplaceLifecycleStage = 'NAVIGATE' | 'FORK' | 'BUILDER' | 'CHECK';
export type MarketplaceDocumentClass =
  | 'MARKETPLACE_DOCUMENT'
  | 'BUILDER_DOCUMENT'
  | 'OTHER_DOCUMENT';
export type MarketplaceResponseClass = 'NONE' | 'SUCCESS' | 'HTTP_ERROR';
export type MarketplaceFailureClass = 'NONE' | 'ABORTED' | 'OTHER';
export type MarketplaceForkState =
  | 'STARTED_AT_FORK'
  | 'NOT_STARTED_AT_FORK'
  | 'FORK_SNAPSHOT_NOT_TAKEN';
export type MarketplaceRouteFulfillState =
  | 'NOT_OBSERVED'
  | 'PENDING_AT_FREEZE'
  | 'RESOLVED'
  | 'REJECTED';
export type MarketplaceResponseFrameOwnership =
  | 'NOT_OBSERVED'
  | 'MAIN_FRAME'
  | 'OTHER_FRAME'
  | 'UNKNOWN';
export type MarketplaceResponseHeaderMatch = 'NOT_OBSERVED' | 'MATCH' | 'MISMATCH' | 'MISSING';
export type MarketplaceResponseFinishedState =
  | 'NOT_OBSERVED'
  | 'PENDING_AT_FREEZE'
  | 'RESOLVED_NULL'
  | 'RESOLVED_ERROR'
  | 'REJECTED';
export type MarketplaceResponseBodyState =
  | 'NOT_OBSERVED'
  | 'PENDING_AT_FREEZE'
  | 'MATCH'
  | 'MISMATCH'
  | 'REJECTED'
  | 'OVERSIZE';

export interface MarketplaceResponseMetadata {
  frameOwnership: Exclude<MarketplaceResponseFrameOwnership, 'NOT_OBSERVED'>;
  jsonContentType: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'>;
  fixtureContentLength: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'>;
  corsOrigin: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'>;
}

export interface MarketplaceLifecycleInvalidFlags {
  duplicateRequest: boolean;
  duplicateResponse: boolean;
  duplicateRouteFulfillStart: boolean;
  duplicateRouteFulfillSettlement: boolean;
  routeFulfillSettlementWithoutStart: boolean;
  duplicateResponseMetadata: boolean;
  duplicateResponseFinishedStart: boolean;
  duplicateResponseFinishedSettlement: boolean;
  responseFinishedSettlementWithoutStart: boolean;
  duplicateResponseBodyStart: boolean;
  duplicateResponseBodySettlement: boolean;
  responseBodySettlementWithoutStart: boolean;
  duplicateTransportFinished: boolean;
  duplicateFailure: boolean;
  duplicateForkSnapshot: boolean;
  repeatedStage: boolean;
  invalidStageOrder: boolean;
}

export interface MarketplaceLifecycleRow {
  slot: number;
  requestOrder: number;
  requestStage: MarketplaceLifecycleStage;
  requestDocument: MarketplaceDocumentClass;
  forkState: MarketplaceForkState;
  routeFulfill: MarketplaceRouteFulfillState;
  routeFulfillStartedOrder: number | null;
  routeFulfillStartedStage: MarketplaceLifecycleStage | null;
  routeFulfillStartedDocument: MarketplaceDocumentClass | null;
  routeFulfillSettlementOrder: number | null;
  routeFulfillSettlementStage: MarketplaceLifecycleStage | null;
  routeFulfillSettlementDocument: MarketplaceDocumentClass | null;
  response: MarketplaceResponseClass;
  responseOrder: number | null;
  responseStage: MarketplaceLifecycleStage | null;
  responseDocument: MarketplaceDocumentClass | null;
  responseMetadataOrder: number | null;
  responseMetadataStage: MarketplaceLifecycleStage | null;
  responseMetadataDocument: MarketplaceDocumentClass | null;
  responseFrameOwnership: MarketplaceResponseFrameOwnership;
  responseJsonContentType: MarketplaceResponseHeaderMatch;
  responseFixtureContentLength: MarketplaceResponseHeaderMatch;
  responseCorsOrigin: MarketplaceResponseHeaderMatch;
  responseFinished: MarketplaceResponseFinishedState;
  responseFinishedStartedOrder: number | null;
  responseFinishedStartedStage: MarketplaceLifecycleStage | null;
  responseFinishedStartedDocument: MarketplaceDocumentClass | null;
  responseFinishedSettlementOrder: number | null;
  responseFinishedSettlementStage: MarketplaceLifecycleStage | null;
  responseFinishedSettlementDocument: MarketplaceDocumentClass | null;
  responseBody: MarketplaceResponseBodyState;
  responseBodyStartedOrder: number | null;
  responseBodyStartedStage: MarketplaceLifecycleStage | null;
  responseBodyStartedDocument: MarketplaceDocumentClass | null;
  responseBodySettlementOrder: number | null;
  responseBodySettlementStage: MarketplaceLifecycleStage | null;
  responseBodySettlementDocument: MarketplaceDocumentClass | null;
  transportFinished: boolean;
  transportFinishedOrder: number | null;
  transportFinishedStage: MarketplaceLifecycleStage | null;
  transportFinishedDocument: MarketplaceDocumentClass | null;
  failure: MarketplaceFailureClass;
  failureOrder: number | null;
  failureStage: MarketplaceLifecycleStage | null;
  failureDocument: MarketplaceDocumentClass | null;
  responseBeforeFailure: boolean | null;
  transportFinishedBeforeFailure: boolean | null;
}

export interface MarketplaceRequestLifecycleSnapshot {
  fixedCase: MarketplaceLifecycleCase;
  viewport: MarketplaceLifecycleViewport;
  frozen: true;
  currentStage: MarketplaceLifecycleStage;
  eventOrder: number;
  stageOrders: Readonly<{
    navigate: number | null;
    fork: number | null;
    builder: number | null;
    check: number | null;
  }>;
  requestOverflow: boolean;
  eventOrderOverflow: boolean;
  invalid: boolean;
  invalidFlags: Readonly<MarketplaceLifecycleInvalidFlags>;
  evidenceIncomplete: boolean;
  rows: readonly Readonly<MarketplaceLifecycleRow>[];
}

interface MutableLifecycleRow {
  requestOrder: number;
  requestStage: MarketplaceLifecycleStage;
  requestDocument: MarketplaceDocumentClass;
  startedAtFork: boolean | null;
  routeFulfillStartedOrder: number | null;
  routeFulfillStartedStage: MarketplaceLifecycleStage | null;
  routeFulfillStartedDocument: MarketplaceDocumentClass | null;
  routeFulfillSettlement: 'RESOLVED' | 'REJECTED' | null;
  routeFulfillSettlementOrder: number | null;
  routeFulfillSettlementStage: MarketplaceLifecycleStage | null;
  routeFulfillSettlementDocument: MarketplaceDocumentClass | null;
  response: Exclude<MarketplaceResponseClass, 'NONE'> | null;
  responseOrder: number | null;
  responseStage: MarketplaceLifecycleStage | null;
  responseDocument: MarketplaceDocumentClass | null;
  responseMetadataOrder: number | null;
  responseMetadataStage: MarketplaceLifecycleStage | null;
  responseMetadataDocument: MarketplaceDocumentClass | null;
  responseFrameOwnership: Exclude<MarketplaceResponseFrameOwnership, 'NOT_OBSERVED'> | null;
  responseJsonContentType: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'> | null;
  responseFixtureContentLength: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'> | null;
  responseCorsOrigin: Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'> | null;
  responseFinishedStartedOrder: number | null;
  responseFinishedStartedStage: MarketplaceLifecycleStage | null;
  responseFinishedStartedDocument: MarketplaceDocumentClass | null;
  responseFinishedSettlement: 'RESOLVED_NULL' | 'RESOLVED_ERROR' | 'REJECTED' | null;
  responseFinishedSettlementOrder: number | null;
  responseFinishedSettlementStage: MarketplaceLifecycleStage | null;
  responseFinishedSettlementDocument: MarketplaceDocumentClass | null;
  responseBodyStartedOrder: number | null;
  responseBodyStartedStage: MarketplaceLifecycleStage | null;
  responseBodyStartedDocument: MarketplaceDocumentClass | null;
  responseBodySettlement: 'MATCH' | 'MISMATCH' | 'REJECTED' | 'OVERSIZE' | null;
  responseBodySettlementOrder: number | null;
  responseBodySettlementStage: MarketplaceLifecycleStage | null;
  responseBodySettlementDocument: MarketplaceDocumentClass | null;
  transportFinishedOrder: number | null;
  transportFinishedStage: MarketplaceLifecycleStage | null;
  transportFinishedDocument: MarketplaceDocumentClass | null;
  failure: Exclude<MarketplaceFailureClass, 'NONE'> | null;
  failureOrder: number | null;
  failureStage: MarketplaceLifecycleStage | null;
  failureDocument: MarketplaceDocumentClass | null;
}

const STAGE_RANK: Readonly<Record<MarketplaceLifecycleStage, number>> = Object.freeze({
  NAVIGATE: 0,
  FORK: 1,
  BUILDER: 2,
  CHECK: 3,
});

function forkState(value: boolean | null): MarketplaceForkState {
  if (value === true) return 'STARTED_AT_FORK';
  if (value === false) return 'NOT_STARTED_AT_FORK';
  return 'FORK_SNAPSHOT_NOT_TAKEN';
}

export class MarketplaceRequestLifecycleTracker<RequestKey extends object> {
  private readonly requests = new Map<RequestKey, MutableLifecycleRow>();
  private readonly rows: MutableLifecycleRow[] = [];
  private readonly invalidFlags: MarketplaceLifecycleInvalidFlags = {
    duplicateRequest: false,
    duplicateResponse: false,
    duplicateRouteFulfillStart: false,
    duplicateRouteFulfillSettlement: false,
    routeFulfillSettlementWithoutStart: false,
    duplicateResponseMetadata: false,
    duplicateResponseFinishedStart: false,
    duplicateResponseFinishedSettlement: false,
    responseFinishedSettlementWithoutStart: false,
    duplicateResponseBodyStart: false,
    duplicateResponseBodySettlement: false,
    responseBodySettlementWithoutStart: false,
    duplicateTransportFinished: false,
    duplicateFailure: false,
    duplicateForkSnapshot: false,
    repeatedStage: false,
    invalidStageOrder: false,
  };
  private readonly stageOrders = {
    navigate: null as number | null,
    fork: null as number | null,
    builder: null as number | null,
    check: null as number | null,
  };
  private currentStage: MarketplaceLifecycleStage = 'NAVIGATE';
  private eventOrder = 0;
  private requestOverflow = false;
  private eventOrderOverflow = false;
  private forkSnapshotted = false;
  private frozenSnapshot: MarketplaceRequestLifecycleSnapshot | null = null;
  private released = false;

  constructor(
    private readonly fixedCase: MarketplaceLifecycleCase,
    private readonly viewport: MarketplaceLifecycleViewport
  ) {}

  private nextOrder(): number | null {
    if (this.eventOrder >= MARKETPLACE_EVENT_ORDER_LIMIT) {
      this.eventOrderOverflow = true;
      return null;
    }
    this.eventOrder += 1;
    return this.eventOrder;
  }

  private active(): boolean {
    return this.frozenSnapshot === null && !this.released;
  }

  markStage(stage: Exclude<MarketplaceLifecycleStage, 'FORK'>): void {
    if (!this.active()) return;
    const order = this.nextOrder();
    if (order === null) return;
    const key = stage.toLowerCase() as 'navigate' | 'builder' | 'check';
    if (this.stageOrders[key] !== null) this.invalidFlags.repeatedStage = true;
    if (STAGE_RANK[stage] < STAGE_RANK[this.currentStage])
      this.invalidFlags.invalidStageOrder = true;
    this.currentStage = stage;
    this.stageOrders[key] ??= order;
  }

  snapshotAtFork(): void {
    if (!this.active()) return;
    const order = this.nextOrder();
    if (order === null) return;
    if (this.forkSnapshotted) {
      this.invalidFlags.duplicateForkSnapshot = true;
      return;
    }
    if (STAGE_RANK.FORK < STAGE_RANK[this.currentStage]) this.invalidFlags.invalidStageOrder = true;
    this.currentStage = 'FORK';
    this.stageOrders.fork = order;
    this.forkSnapshotted = true;
    for (const row of this.rows) row.startedAtFork = true;
  }

  recordRequest(request: RequestKey, documentClass: MarketplaceDocumentClass): boolean {
    if (!this.active()) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (this.requests.has(request)) {
      this.invalidFlags.duplicateRequest = true;
      return false;
    }
    if (this.rows.length >= MARKETPLACE_REQUEST_LIMIT) {
      this.requestOverflow = true;
      return false;
    }
    const row: MutableLifecycleRow = {
      requestOrder: order,
      requestStage: this.currentStage,
      requestDocument: documentClass,
      startedAtFork: this.forkSnapshotted ? false : null,
      routeFulfillStartedOrder: null,
      routeFulfillStartedStage: null,
      routeFulfillStartedDocument: null,
      routeFulfillSettlement: null,
      routeFulfillSettlementOrder: null,
      routeFulfillSettlementStage: null,
      routeFulfillSettlementDocument: null,
      response: null,
      responseOrder: null,
      responseStage: null,
      responseDocument: null,
      responseMetadataOrder: null,
      responseMetadataStage: null,
      responseMetadataDocument: null,
      responseFrameOwnership: null,
      responseJsonContentType: null,
      responseFixtureContentLength: null,
      responseCorsOrigin: null,
      responseFinishedStartedOrder: null,
      responseFinishedStartedStage: null,
      responseFinishedStartedDocument: null,
      responseFinishedSettlement: null,
      responseFinishedSettlementOrder: null,
      responseFinishedSettlementStage: null,
      responseFinishedSettlementDocument: null,
      responseBodyStartedOrder: null,
      responseBodyStartedStage: null,
      responseBodyStartedDocument: null,
      responseBodySettlement: null,
      responseBodySettlementOrder: null,
      responseBodySettlementStage: null,
      responseBodySettlementDocument: null,
      transportFinishedOrder: null,
      transportFinishedStage: null,
      transportFinishedDocument: null,
      failure: null,
      failureOrder: null,
      failureStage: null,
      failureDocument: null,
    };
    this.rows.push(row);
    this.requests.set(request, row);
    return true;
  }

  recordRouteFulfillStart(request: RequestKey, documentClass: MarketplaceDocumentClass): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.routeFulfillStartedOrder !== null) {
      this.invalidFlags.duplicateRouteFulfillStart = true;
      return false;
    }
    row.routeFulfillStartedOrder = order;
    row.routeFulfillStartedStage = this.currentStage;
    row.routeFulfillStartedDocument = documentClass;
    return true;
  }

  recordRouteFulfillSettlement(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    settlement: 'RESOLVED' | 'REJECTED'
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.routeFulfillSettlementOrder !== null) {
      this.invalidFlags.duplicateRouteFulfillSettlement = true;
      return false;
    }
    if (row.routeFulfillStartedOrder === null) {
      this.invalidFlags.routeFulfillSettlementWithoutStart = true;
      return false;
    }
    row.routeFulfillSettlement = settlement;
    row.routeFulfillSettlementOrder = order;
    row.routeFulfillSettlementStage = this.currentStage;
    row.routeFulfillSettlementDocument = documentClass;
    return true;
  }

  recordResponseMetadata(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    metadata: MarketplaceResponseMetadata
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseMetadataOrder !== null) {
      this.invalidFlags.duplicateResponseMetadata = true;
      return false;
    }
    row.responseMetadataOrder = order;
    row.responseMetadataStage = this.currentStage;
    row.responseMetadataDocument = documentClass;
    row.responseFrameOwnership = metadata.frameOwnership;
    row.responseJsonContentType = metadata.jsonContentType;
    row.responseFixtureContentLength = metadata.fixtureContentLength;
    row.responseCorsOrigin = metadata.corsOrigin;
    return true;
  }

  recordResponseFinishedStart(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseFinishedStartedOrder !== null) {
      this.invalidFlags.duplicateResponseFinishedStart = true;
      return false;
    }
    row.responseFinishedStartedOrder = order;
    row.responseFinishedStartedStage = this.currentStage;
    row.responseFinishedStartedDocument = documentClass;
    return true;
  }

  recordResponseFinishedSettlement(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    settlement: 'RESOLVED_NULL' | 'RESOLVED_ERROR' | 'REJECTED'
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseFinishedSettlementOrder !== null) {
      this.invalidFlags.duplicateResponseFinishedSettlement = true;
      return false;
    }
    if (row.responseFinishedStartedOrder === null) {
      this.invalidFlags.responseFinishedSettlementWithoutStart = true;
      return false;
    }
    row.responseFinishedSettlement = settlement;
    row.responseFinishedSettlementOrder = order;
    row.responseFinishedSettlementStage = this.currentStage;
    row.responseFinishedSettlementDocument = documentClass;
    return true;
  }

  recordResponseBodyStart(request: RequestKey, documentClass: MarketplaceDocumentClass): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseBodyStartedOrder !== null) {
      this.invalidFlags.duplicateResponseBodyStart = true;
      return false;
    }
    row.responseBodyStartedOrder = order;
    row.responseBodyStartedStage = this.currentStage;
    row.responseBodyStartedDocument = documentClass;
    return true;
  }

  recordResponseBodyBytes(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    received: Uint8Array,
    expected: Uint8Array
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    let settlement: 'MATCH' | 'MISMATCH' | 'OVERSIZE';
    if (received.byteLength > MARKETPLACE_RESPONSE_BODY_LIMIT) settlement = 'OVERSIZE';
    else if (
      received.byteLength === expected.byteLength &&
      received.every((byte, index) => byte === expected[index])
    )
      settlement = 'MATCH';
    else settlement = 'MISMATCH';
    return this.recordResponseBodySettlement(request, documentClass, settlement);
  }

  recordResponseBodyRejected(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass
  ): boolean {
    return this.recordResponseBodySettlement(request, documentClass, 'REJECTED');
  }

  private recordResponseBodySettlement(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    settlement: 'MATCH' | 'MISMATCH' | 'REJECTED' | 'OVERSIZE'
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseBodySettlementOrder !== null) {
      this.invalidFlags.duplicateResponseBodySettlement = true;
      return false;
    }
    if (row.responseBodyStartedOrder === null) {
      this.invalidFlags.responseBodySettlementWithoutStart = true;
      return false;
    }
    row.responseBodySettlement = settlement;
    row.responseBodySettlementOrder = order;
    row.responseBodySettlementStage = this.currentStage;
    row.responseBodySettlementDocument = documentClass;
    return true;
  }

  recordResponse(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    response: Exclude<MarketplaceResponseClass, 'NONE'>
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.responseOrder !== null) {
      this.invalidFlags.duplicateResponse = true;
      return false;
    }
    row.response = response;
    row.responseOrder = order;
    row.responseStage = this.currentStage;
    row.responseDocument = documentClass;
    return true;
  }

  recordTransportFinished(request: RequestKey, documentClass: MarketplaceDocumentClass): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.transportFinishedOrder !== null) {
      this.invalidFlags.duplicateTransportFinished = true;
      return false;
    }
    row.transportFinishedOrder = order;
    row.transportFinishedStage = this.currentStage;
    row.transportFinishedDocument = documentClass;
    return true;
  }

  recordFailure(
    request: RequestKey,
    documentClass: MarketplaceDocumentClass,
    failure: Exclude<MarketplaceFailureClass, 'NONE'>
  ): boolean {
    if (!this.active()) return false;
    const row = this.requests.get(request);
    if (!row) return false;
    const order = this.nextOrder();
    if (order === null) return false;
    if (row.failureOrder !== null) {
      this.invalidFlags.duplicateFailure = true;
      return false;
    }
    row.failure = failure;
    row.failureOrder = order;
    row.failureStage = this.currentStage;
    row.failureDocument = documentClass;
    return true;
  }

  freeze(): MarketplaceRequestLifecycleSnapshot {
    if (this.frozenSnapshot) return this.frozenSnapshot;
    const invalidFlags = Object.freeze({ ...this.invalidFlags });
    const invalid = Object.values(invalidFlags).some(Boolean);
    const rows = Object.freeze(
      this.rows.map((row, index) =>
        Object.freeze<MarketplaceLifecycleRow>({
          slot: index + 1,
          requestOrder: row.requestOrder,
          requestStage: row.requestStage,
          requestDocument: row.requestDocument,
          forkState: forkState(row.startedAtFork),
          routeFulfill:
            row.routeFulfillStartedOrder === null
              ? 'NOT_OBSERVED'
              : (row.routeFulfillSettlement ?? 'PENDING_AT_FREEZE'),
          routeFulfillStartedOrder: row.routeFulfillStartedOrder,
          routeFulfillStartedStage: row.routeFulfillStartedStage,
          routeFulfillStartedDocument: row.routeFulfillStartedDocument,
          routeFulfillSettlementOrder: row.routeFulfillSettlementOrder,
          routeFulfillSettlementStage: row.routeFulfillSettlementStage,
          routeFulfillSettlementDocument: row.routeFulfillSettlementDocument,
          response: row.response ?? 'NONE',
          responseOrder: row.responseOrder,
          responseStage: row.responseStage,
          responseDocument: row.responseDocument,
          responseMetadataOrder: row.responseMetadataOrder,
          responseMetadataStage: row.responseMetadataStage,
          responseMetadataDocument: row.responseMetadataDocument,
          responseFrameOwnership: row.responseFrameOwnership ?? 'NOT_OBSERVED',
          responseJsonContentType: row.responseJsonContentType ?? 'NOT_OBSERVED',
          responseFixtureContentLength: row.responseFixtureContentLength ?? 'NOT_OBSERVED',
          responseCorsOrigin: row.responseCorsOrigin ?? 'NOT_OBSERVED',
          responseFinished:
            row.responseFinishedStartedOrder === null
              ? 'NOT_OBSERVED'
              : (row.responseFinishedSettlement ?? 'PENDING_AT_FREEZE'),
          responseFinishedStartedOrder: row.responseFinishedStartedOrder,
          responseFinishedStartedStage: row.responseFinishedStartedStage,
          responseFinishedStartedDocument: row.responseFinishedStartedDocument,
          responseFinishedSettlementOrder: row.responseFinishedSettlementOrder,
          responseFinishedSettlementStage: row.responseFinishedSettlementStage,
          responseFinishedSettlementDocument: row.responseFinishedSettlementDocument,
          responseBody:
            row.responseBodyStartedOrder === null
              ? 'NOT_OBSERVED'
              : (row.responseBodySettlement ?? 'PENDING_AT_FREEZE'),
          responseBodyStartedOrder: row.responseBodyStartedOrder,
          responseBodyStartedStage: row.responseBodyStartedStage,
          responseBodyStartedDocument: row.responseBodyStartedDocument,
          responseBodySettlementOrder: row.responseBodySettlementOrder,
          responseBodySettlementStage: row.responseBodySettlementStage,
          responseBodySettlementDocument: row.responseBodySettlementDocument,
          transportFinished: row.transportFinishedOrder !== null,
          transportFinishedOrder: row.transportFinishedOrder,
          transportFinishedStage: row.transportFinishedStage,
          transportFinishedDocument: row.transportFinishedDocument,
          failure: row.failure ?? 'NONE',
          failureOrder: row.failureOrder,
          failureStage: row.failureStage,
          failureDocument: row.failureDocument,
          responseBeforeFailure:
            row.responseOrder !== null && row.failureOrder !== null
              ? row.responseOrder < row.failureOrder
              : null,
          transportFinishedBeforeFailure:
            row.transportFinishedOrder !== null && row.failureOrder !== null
              ? row.transportFinishedOrder < row.failureOrder
              : null,
        })
      )
    );
    this.frozenSnapshot = Object.freeze({
      fixedCase: this.fixedCase,
      viewport: this.viewport,
      frozen: true,
      currentStage: this.currentStage,
      eventOrder: this.eventOrder,
      stageOrders: Object.freeze({ ...this.stageOrders }),
      requestOverflow: this.requestOverflow,
      eventOrderOverflow: this.eventOrderOverflow,
      invalid,
      invalidFlags,
      evidenceIncomplete: this.requestOverflow || this.eventOrderOverflow || invalid,
      rows,
    });
    return this.frozenSnapshot;
  }

  releaseReferences(): void {
    this.requests.clear();
    this.rows.length = 0;
    this.released = true;
  }
}

function observedDocumentClass(
  readDocumentClass: () => MarketplaceDocumentClass
): MarketplaceDocumentClass {
  try {
    return readDocumentClass();
  } catch {
    return 'OTHER_DOCUMENT';
  }
}

export function observeMarketplaceRouteFulfill<RequestKey extends object, Result>(
  tracker: MarketplaceRequestLifecycleTracker<RequestKey>,
  request: RequestKey,
  readDocumentClass: () => MarketplaceDocumentClass,
  fulfill: () => Promise<Result>
): Promise<Result> {
  const started = tracker.recordRouteFulfillStart(
    request,
    observedDocumentClass(readDocumentClass)
  );
  let completion: Promise<Result>;
  try {
    completion = fulfill();
  } catch (error) {
    if (started)
      tracker.recordRouteFulfillSettlement(
        request,
        observedDocumentClass(readDocumentClass),
        'REJECTED'
      );
    throw error;
  }
  if (started) {
    void completion
      .then(
        () =>
          tracker.recordRouteFulfillSettlement(
            request,
            observedDocumentClass(readDocumentClass),
            'RESOLVED'
          ),
        () =>
          tracker.recordRouteFulfillSettlement(
            request,
            observedDocumentClass(readDocumentClass),
            'REJECTED'
          )
      )
      .catch(() => undefined);
  }
  return completion;
}

export function observeMarketplaceResponseFinished<RequestKey extends object>(
  tracker: MarketplaceRequestLifecycleTracker<RequestKey>,
  request: RequestKey,
  readDocumentClass: () => MarketplaceDocumentClass,
  finished: () => Promise<null | Error>
): boolean {
  if (!tracker.recordResponseFinishedStart(request, observedDocumentClass(readDocumentClass)))
    return false;
  let completion: Promise<null | Error>;
  try {
    completion = finished();
  } catch {
    tracker.recordResponseFinishedSettlement(
      request,
      observedDocumentClass(readDocumentClass),
      'REJECTED'
    );
    return true;
  }
  void completion
    .then(
      (value) =>
        tracker.recordResponseFinishedSettlement(
          request,
          observedDocumentClass(readDocumentClass),
          value === null ? 'RESOLVED_NULL' : 'RESOLVED_ERROR'
        ),
      () =>
        tracker.recordResponseFinishedSettlement(
          request,
          observedDocumentClass(readDocumentClass),
          'REJECTED'
        )
    )
    .catch(() => undefined);
  return true;
}

export function observeMarketplaceResponseBody<RequestKey extends object>(
  tracker: MarketplaceRequestLifecycleTracker<RequestKey>,
  request: RequestKey,
  readDocumentClass: () => MarketplaceDocumentClass,
  expected: Uint8Array,
  body: () => Promise<Uint8Array>
): boolean {
  if (!tracker.recordResponseBodyStart(request, observedDocumentClass(readDocumentClass)))
    return false;
  let completion: Promise<Uint8Array>;
  try {
    // Playwright's response.body() is a whole-body API. The fixed cap classifies
    // the returned allocation; it cannot limit the browser-side allocation itself.
    completion = body();
  } catch {
    tracker.recordResponseBodyRejected(request, observedDocumentClass(readDocumentClass));
    return true;
  }
  void completion
    .then(
      (received) =>
        tracker.recordResponseBodyBytes(
          request,
          observedDocumentClass(readDocumentClass),
          received,
          expected
        ),
      () => tracker.recordResponseBodyRejected(request, observedDocumentClass(readDocumentClass))
    )
    .catch(() => undefined);
  return true;
}
