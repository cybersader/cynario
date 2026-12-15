import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const suiteFilename = fileURLToPath(
  new NodeURL('../../../scripts/audience-csp-browser-suite.ts', import.meta.url)
);
const fixtureFilename = fileURLToPath(
  new NodeURL('../../../scripts/fixtures/AudienceCspFixture.svelte', import.meta.url)
);
if (statSync(suiteFilename).size > 384 * 1024)
  throw new Error('Audience suite source exceeds relay extraction bound');
if (statSync(fixtureFilename).size > 64 * 1024)
  throw new Error('Audience fixture source exceeds receive extraction bound');

const suiteSource = ts.createSourceFile(
  suiteFilename,
  readFileSync(suiteFilename, 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const protocolCase = suiteSource.statements.find(
  (node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'protocolCase'
);
if (!protocolCase || !protocolCase.body) throw new Error('Expected protocolCase declaration');
const protocolCaseBody = protocolCase.body;
const protocolCaseText = protocolCase.getText(suiteSource);

const relayFunctionNames = [
  'validEndpoint',
  'deliver',
  'settle',
  'markCancellation',
  'cancelPackets',
  'pump',
  'retire',
] as const;
function relayFunctions(): string {
  const matches = new Map<string, ts.FunctionDeclaration>();
  function visit(node: ts.Node): void {
    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      relayFunctionNames.includes(node.name.text as (typeof relayFunctionNames)[number])
    )
      matches.set(node.name.text, node);
    ts.forEachChild(node, visit);
  }
  visit(protocolCaseBody);
  if (matches.size !== relayFunctionNames.length)
    throw new Error('Expected every relay settlement function exactly once');
  return relayFunctionNames.map((name) => matches.get(name)!.getText(suiteSource)).join('\n');
}

const fixtureSource = readFileSync(fixtureFilename, 'utf8');
const scriptMatch = fixtureSource.match(/<script lang="ts">([\s\S]*?)<\/script>/);
if (!scriptMatch) throw new Error('Expected Audience fixture TypeScript block');
const fixtureScript = ts.createSourceFile(
  fixtureFilename,
  scriptMatch[1],
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS
);
function fixtureReceiveMethod(): string {
  let match: ts.MethodDeclaration | null = null;
  function visit(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'protocol' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      const receive = node.initializer.properties.find(
        (property): property is ts.MethodDeclaration =>
          ts.isMethodDeclaration(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === 'receive'
      );
      if (receive) match = receive;
    }
    ts.forEachChild(node, visit);
  }
  visit(fixtureScript);
  if (!match) throw new Error('Expected fixture protocol.receive method');
  return (match as ts.MethodDeclaration).getText(fixtureScript);
}

const relayFactoryCode = ts.transpileModule(
  `${relayFunctions()}\nreturn { pump, retire, cancelPackets, state: () => ({ pumping, inFlight, failure }) };`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText;
const fixtureFactoryCode = ts.transpileModule(
  `const protocol = { ${fixtureReceiveMethod()} }; return protocol.receive.bind(protocol);`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText;

type Cancellation = 'NONE' | 'RECIPIENT_RETIRED' | 'HARD';
interface RelayDelivery {
  kind: 'joined' | 'left' | 'muted' | 'message';
  peer: string;
  version: number;
  wrapper?: string;
}
interface RelayEndpoint {
  id: string;
  channel: string;
  slot: {
    endpoint: RelayEndpoint | null;
    silent: boolean;
    page: {
      evaluate(
        callback: (input: { id: string; event: RelayDelivery }) => boolean,
        input: { id: string; event: RelayDelivery }
      ): Promise<boolean>;
    };
  };
  active: boolean;
  packets: number;
  bytes: number;
}
interface RelayLink {
  a: RelayEndpoint;
  b: RelayEndpoint;
  version: number;
}
interface RelayPacket {
  from: RelayEndpoint;
  to: RelayEndpoint;
  link: RelayLink;
  version: number;
  ticket: number;
  wrapper: string;
  bytes: number;
  cancellation: Cancellation;
  settled: boolean;
  resolve(): void;
  reject(reason: Error): void;
}
interface RelayApi {
  pump(): void;
  retire(entry: RelayEndpoint): Promise<void>;
  cancelPackets(
    matches: (packet: RelayPacket) => boolean,
    cancellation?: Exclude<Cancellation, 'NONE'>
  ): void;
  state(): { pumping: Promise<void> | null; inFlight: RelayPacket | null; failure: string | null };
}
interface FixtureEntry {
  callbacks: {
    message(packet: unknown, peer: string): void;
    joined(peer: string): void;
    left(peer: string): void;
  };
  current(): boolean;
  links: Map<string, { version: number; enabled: boolean }>;
}
type FixtureReceive = (id: string, event: RelayDelivery) => boolean;

function actualFixtureReceive(transports: Map<string, FixtureEntry>): FixtureReceive {
  const factory = new Function(
    'transports',
    'protocolClosed',
    'decodeAudienceTransportPacket',
    'protocolCheck',
    fixtureFactoryCode
  ) as (
    transports: Map<string, FixtureEntry>,
    protocolClosed: boolean,
    decode: (wrapper: string | undefined) => unknown,
    check: (value: unknown) => void
  ) => FixtureReceive;
  return factory(
    transports,
    false,
    (wrapper) => wrapper ?? null,
    (value) => {
      if (!value) throw new Error('fixture-protocol-check');
    }
  );
}

function actualRelay(bindings: Record<string, unknown>): RelayApi {
  const names = Object.keys(bindings);
  const factory = new Function(...names, relayFactoryCode) as (...values: unknown[]) => RelayApi;
  return factory(...Object.values(bindings));
}

function endpoint(id: string): RelayEndpoint {
  const entry: RelayEndpoint = {
    id,
    channel: 'room-a',
    slot: {
      endpoint: null,
      silent: false,
      page: { evaluate: async () => false },
    },
    active: true,
    packets: 0,
    bytes: 0,
  } satisfies RelayEndpoint;
  entry.slot.endpoint = entry;
  return entry;
}

function packet(
  from: RelayEndpoint,
  to: RelayEndpoint,
  link: RelayLink,
  wrapper: string,
  ticket: number
): { value: RelayPacket; settlement: Promise<'RESOLVED' | 'REJECTED'> } {
  let resolvePacket!: () => void;
  let rejectPacket!: (reason: Error) => void;
  const pending = new Promise<void>((resolve, reject) => {
    resolvePacket = resolve;
    rejectPacket = reject;
  });
  const settlement = pending.then(
    () => 'RESOLVED' as const,
    () => 'REJECTED' as const
  );
  return {
    value: {
      from,
      to,
      link,
      version: link.version,
      ticket,
      wrapper,
      bytes: wrapper.length,
      cancellation: 'NONE',
      settled: false,
      resolve: resolvePacket,
      reject: rejectPacket,
    },
    settlement,
  };
}

function harness(wrappers = ['packet']) {
  const from = endpoint('sender');
  const to = endpoint('recipient');
  const link: RelayLink = { a: from, b: to, version: 1 };
  const handles = wrappers.map((wrapper, index) => packet(from, to, link, wrapper, index + 1));
  const queue = handles.map((handle) => handle.value);
  const totalBytes = queue.reduce((sum, item) => sum + item.bytes, 0);
  for (const item of queue) {
    item.from.packets += 1;
    item.from.bytes += item.bytes;
    item.to.packets += 1;
    item.to.bytes += item.bytes;
  }
  const endpoints = new Map([
    [from.id, from],
    [to.id, to],
  ]);
  let current = true;
  const dispatch = { current: null as (() => void | Promise<void>) | null };
  let onMessage: (value: unknown, peer: string) => void = () => {};
  const transports = new Map<string, FixtureEntry>();
  transports.set(to.id, {
    callbacks: {
      message: (value, peer) => onMessage(value, peer),
      joined: vi.fn(),
      left: vi.fn(),
    },
    current: () => current,
    links: new Map([[from.id, { version: link.version, enabled: true }]]),
  });
  const receive = actualFixtureReceive(transports);
  const protocolWindow = { __audienceProtocol: { receive } };
  to.slot.page.evaluate = async (callback, input) => {
    await dispatch.current?.();
    return callback(input);
  };
  const relay = actualRelay({
    closing: false,
    endpoints,
    tracked: <T>(value: Promise<T>) => value,
    check: () => {},
    queue,
    pumping: null,
    inFlight: null,
    packets: queue.length,
    bytes: totalBytes,
    links: [link],
    holdLeft: true,
    heldLeft: [],
    leftDeliveries: 0,
    refuse: () => {
      throw new Error('relay-refused');
    },
    failure: null,
    window: protocolWindow,
  });
  return {
    from,
    to,
    link,
    handles,
    relay,
    setCurrent(value: boolean) {
      current = value;
    },
    dropTransport() {
      transports.delete(to.id);
    },
    beforeDispatch(action: () => void | Promise<void>) {
      dispatch.current = action;
    },
    onMessage(action: (value: unknown, peer: string) => void) {
      onMessage = action;
    },
    async pump() {
      relay.pump();
      const pumping = relay.state().pumping;
      if (!pumping) throw new Error('Expected relay pump promise');
      await pumping;
    },
  };
}

describe('Audience fixture relay settlement', () => {
  it('resolves after completed recipient callback dispatch even when that callback retires the recipient', async () => {
    const relay = harness();
    let retirement: Promise<void> | null = null;
    relay.onMessage(() => {
      retirement = relay.relay.retire(relay.to);
    });

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('RESOLVED');
    await retirement;
    expect(relay.to.active).toBe(false);
  });

  it('rejects when recipient retirement happens before callback invocation', async () => {
    const relay = harness();
    relay.beforeDispatch(async () => {
      relay.dropTransport();
      await relay.relay.retire(relay.to);
    });

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('rejects a false fixture dispatch result', async () => {
    const relay = harness();
    relay.setCurrent(false);

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('rejects failed callback dispatch despite recipient retirement', async () => {
    const relay = harness();
    const callbackFailure = new Error('callback-failure');
    relay.onMessage(() => {
      void relay.relay.retire(relay.to);
      throw callbackFailure;
    });

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('rejects queued work when its recipient retires', async () => {
    const relay = harness();

    await relay.relay.retire(relay.to);

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('keeps sender abort as a hard failure after recipient callback completion', async () => {
    const relay = harness();
    relay.onMessage(() => {
      relay.relay.cancelPackets((item) => item === relay.handles[0].value);
    });

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('keeps cleanup cancellation as a hard failure after recipient callback completion', async () => {
    const relay = harness();
    relay.onMessage(() => {
      relay.relay.cancelPackets(() => true);
    });

    await relay.pump();

    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('retains FIFO delivery for the current generation', async () => {
    const relay = harness(['first', 'second']);
    const received: unknown[] = [];
    relay.onMessage((value) => received.push(value));

    await relay.pump();

    expect(received).toEqual(['first', 'second']);
    await expect(Promise.all(relay.handles.map((handle) => handle.settlement))).resolves.toEqual([
      'RESOLVED',
      'RESOLVED',
    ]);
  });

  it('rejects without dispatch when the queued generation is stale', async () => {
    const relay = harness();
    relay.handles[0].value.version -= 1;
    const callback = vi.fn();
    relay.onMessage(callback);

    await relay.pump();

    expect(callback).not.toHaveBeenCalled();
    expect(await relay.handles[0].settlement).toBe('REJECTED');
  });

  it('retains exact-target and same-room admission protections in the actual relay source', () => {
    expect(protocolCaseText).toContain(
      'target === entry || target.channel !== entry.channel || !target.ready'
    );
    expect(protocolCaseText).toContain(
      "request.op !== 'send' || keys !== 'op,target,ticket,wrapper'"
    );
    expect(protocolCaseText).toContain('packet.link.version === packet.version');
  });
});
