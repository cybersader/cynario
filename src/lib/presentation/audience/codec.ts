import {
  AUDIENCE_LIMITS as L,
  AUDIENCE_MAX_COUNTER,
  type AudienceView,
  type AudienceViewTuple,
  type AudienceTheme,
  type AudienceInvite,
  type AudienceInviteParts,
  type AudienceRequestTuple,
  type AudienceHostTuple,
  type AudiencePacketHeader,
} from './types';
import { audienceTextValid, validateAudienceHtml, validateAudienceSlideHtml } from './surface';

export const utf8 = new TextEncoder();
const fatalUtf8 = new TextDecoder('utf-8', { fatal: true });
const themes: readonly AudienceTheme[] = [
  'briefing-v1',
  'black',
  'white',
  'simple',
  'night',
  'league',
];
export function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}
export function unbase64url(value: unknown, size: number): Uint8Array | null {
  if (
    typeof value !== 'string' ||
    value.length !== Math.ceil((size * 8) / 6) ||
    !/^[A-Za-z0-9_-]+$/u.test(value)
  )
    return null;
  try {
    const raw = atob(
      value.replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - (value.length % 4)) % 4)
    );
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    return bytes.byteLength === size && base64url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}
export function parseAudienceInvite(fragment: string): AudienceInvite | null {
  const text = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (text.length !== 180) return null;
  const parts = text.split('.');
  if (
    parts.length !== 5 ||
    parts[0] !== 'a1' ||
    !unbase64url(parts[1], 16) ||
    !unbase64url(parts[2], 16) ||
    !unbase64url(parts[3], 32)
  )
    return null;
  const key = unbase64url(parts[4], 65);
  return key?.[0] === 4 ? (text as AudienceInvite) : null;
}
export function inviteParts(invite: AudienceInvite): AudienceInviteParts {
  const valid = parseAudienceInvite(invite);
  if (!valid) throw new Error('invalid-invite');
  const p = valid.split('.');
  return {
    session: unbase64url(p[1], 16)!,
    epoch: unbase64url(p[2], 16)!,
    capability: unbase64url(p[3], 32)!,
    publicKey: unbase64url(p[4], 65)!,
  };
}
export function makeAudienceInvite(parts: AudienceInviteParts): AudienceInvite {
  const result = parseAudienceInvite(
    `a1.${base64url(parts.session)}.${base64url(parts.epoch)}.${base64url(parts.capability)}.${base64url(parts.publicKey)}`
  );
  if (!result) throw new Error('invalid-invite');
  return result;
}
export function buildAudienceInviteUrl(origin: string, invite: AudienceInvite): string {
  if (!parseAudienceInvite(invite)) throw new Error('invalid-invite');
  const base = new URL(origin);
  if (
    !['https:', 'http:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.origin !== origin
  )
    throw new Error('invalid-origin');
  return `${base.origin}/audience#${invite}`;
}
function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}
export function viewToTuple(view: AudienceView): AudienceViewTuple | null {
  if (!view || view.version !== 1) return null;
  if (view.kind === 'unavailable') {
    return exactKeys(view, ['version', 'kind', 'reason']) &&
      ['pending', 'unsupported', 'oversized'].includes(view.reason)
      ? ['unavailable', view.reason]
      : null;
  }
  if (
    !audienceTextValid(view.sceneTitle, L.titleBytes) ||
    (view.kind === 'slides'
      ? validateAudienceSlideHtml(view.bodyHtml)
      : validateAudienceHtml(view.bodyHtml)) !== view.bodyHtml
  )
    return null;
  let result: AudienceViewTuple;
  if (view.kind === 'slides') {
    if (
      !exactKeys(view, [
        'version',
        'kind',
        'sceneTitle',
        'bodyHtml',
        'theme',
        'logicalWidthPx',
        'logicalHeightPx',
      ]) ||
      !themes.includes(view.theme) ||
      ![view.logicalWidthPx, view.logicalHeightPx].every(
        (n) => Number.isInteger(n) && n >= L.minViewport && n <= L.maxViewport
      )
    )
      return null;
    result = [
      'slides',
      view.sceneTitle,
      view.bodyHtml,
      view.theme,
      view.logicalWidthPx,
      view.logicalHeightPx,
    ];
  } else if (view.kind === 'decision') {
    if (
      !exactKeys(view, ['version', 'kind', 'sceneTitle', 'bodyHtml', 'choices']) ||
      !Array.isArray(view.choices) ||
      view.choices.length > L.choices ||
      view.choices.some(
        (c) =>
          !exactKeys(c, ['label', 'availability']) ||
          !audienceTextValid(c.label, L.labelBytes) ||
          (c.availability !== 'available' && c.availability !== 'unavailable')
      )
    )
      return null;
    result = [
      'decision',
      view.sceneTitle,
      view.bodyHtml,
      view.choices.map((c) => [c.label, c.availability] as const),
    ];
  } else return null;
  return utf8.encode(JSON.stringify(result)).byteLength <= L.viewBytes ? result : null;
}
export function tupleToView(tuple: unknown): AudienceView | null {
  if (!Array.isArray(tuple)) return null;
  let view: AudienceView;
  if (
    tuple[0] === 'unavailable' &&
    tuple.length === 2 &&
    ['pending', 'unsupported', 'oversized'].includes(tuple[1])
  ) {
    view = { version: 1, kind: 'unavailable', reason: tuple[1] };
  } else if (tuple[0] === 'slides' && tuple.length === 6) {
    view = {
      version: 1,
      kind: 'slides',
      sceneTitle: tuple[1],
      bodyHtml: tuple[2],
      theme: tuple[3],
      logicalWidthPx: tuple[4],
      logicalHeightPx: tuple[5],
    };
  } else if (
    tuple[0] === 'decision' &&
    tuple.length === 4 &&
    Array.isArray(tuple[3]) &&
    tuple[3].length <= L.choices
  ) {
    if (tuple[3].some((c: unknown) => !Array.isArray(c) || c.length !== 2)) return null;
    view = {
      version: 1,
      kind: 'decision',
      sceneTitle: tuple[1],
      bodyHtml: tuple[2],
      choices: Object.freeze(
        tuple[3].map((c: [string, 'available' | 'unavailable']) =>
          Object.freeze({ label: c[0], availability: c[1] })
        )
      ),
    };
  } else return null;
  return viewToTuple(view) ? Object.freeze(view) : null;
}
export function validateAudienceView(value: unknown): AudienceView | null {
  const tuple = viewToTuple(value as AudienceView);
  return tuple ? tupleToView(tuple) : null;
}
export function revisionValid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(0|[1-9][0-9]{0,19})$/u.test(value) &&
    BigInt(value) <= AUDIENCE_MAX_COUNTER
  );
}
export function peerValid(value: unknown): value is string {
  if (!audienceTextValid(value, 128) || value.length === 0) return false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  return true;
}
export function requestValid(value: unknown): value is AudienceRequestTuple {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value[0] === 'challenge' &&
    !!unbase64url(value[1], 32) &&
    peerValid(value[2])
  );
}
export function hostTupleValid(value: unknown): value is AudienceHostTuple {
  if (
    !Array.isArray(value) ||
    !peerValid(value[1]) ||
    !peerValid(value[2]) ||
    !unbase64url(value[3], 16)
  )
    return false;
  if (value[0] === 'end') return value.length === 4;
  if (value[0] === 'proof')
    return (
      value.length === 7 &&
      !!unbase64url(value[4], 32) &&
      revisionValid(value[5]) &&
      !!tupleToView(value[6])
    );
  return (
    value[0] === 'update' &&
    value.length === 6 &&
    revisionValid(value[4]) &&
    !!tupleToView(value[5])
  );
}
function parseCanonical(bytes: Uint8Array, max: number): unknown {
  if (bytes.byteLength > max) return null;
  try {
    const text = fatalUtf8.decode(bytes);
    let depth = 0,
      quoted = false,
      escaped = false;
    for (const char of text) {
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '[') {
        if (++depth > 8) return null;
      } else if (char === ']') {
        if (--depth < 0) return null;
      } else if (char === '{' || char === '}') return null;
    }
    if (depth !== 0 || quoted) return null;
    const result: unknown = JSON.parse(text);
    return JSON.stringify(result) === text ? result : null;
  } catch {
    return null;
  }
}
export function encodeRequest(value: AudienceRequestTuple): Uint8Array {
  if (!requestValid(value)) throw new Error('invalid-packet');
  const bytes = utf8.encode(JSON.stringify(value));
  if (bytes.byteLength > L.requestBytes) throw new Error('invalid-packet');
  return bytes;
}
export function decodeRequest(bytes: Uint8Array): AudienceRequestTuple | null {
  const value = parseCanonical(bytes, L.requestBytes);
  return requestValid(value) ? value : null;
}
export function encodeHostTuple(value: AudienceHostTuple): Uint8Array {
  if (!hostTupleValid(value)) throw new Error('invalid-packet');
  const bytes = utf8.encode(JSON.stringify(value));
  if (bytes.byteLength > L.payloadBytes) throw new Error('invalid-packet');
  return bytes;
}
export function decodeHostTuple(bytes: Uint8Array): AudienceHostTuple | null {
  const value = parseCanonical(bytes, L.payloadBytes);
  return hostTupleValid(value) ? value : null;
}
export function encodeHeader(value: AudiencePacketHeader): Uint8Array {
  if (
    (value.role !== 0 && value.role !== 1) ||
    value.session.length !== 16 ||
    value.epoch.length !== 16 ||
    value.sender.length !== 16 ||
    value.counter < 1n ||
    value.counter > AUDIENCE_MAX_COUNTER
  )
    throw new Error('invalid-packet');
  const bytes = new Uint8Array(61);
  bytes.set([67, 89, 65, 49, value.role]);
  bytes.set(value.session, 5);
  bytes.set(value.epoch, 21);
  bytes.set(value.sender, 37);
  new DataView(bytes.buffer).setBigUint64(53, value.counter, false);
  return bytes;
}
export function decodeHeader(packet: Uint8Array): AudiencePacketHeader | null {
  if (
    packet.byteLength < 77 ||
    packet.byteLength > L.packetBytes ||
    packet[0] !== 67 ||
    packet[1] !== 89 ||
    packet[2] !== 65 ||
    packet[3] !== 49 ||
    (packet[4] !== 0 && packet[4] !== 1)
  )
    return null;
  if (packet[4] === 0 && packet.byteLength > L.requestPacketBytes) return null;
  const counter = new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getBigUint64(
    53,
    false
  );
  if (counter === 0n) return null;
  return {
    role: packet[4],
    session: packet.slice(5, 21),
    epoch: packet.slice(21, 37),
    sender: packet.slice(37, 53),
    counter,
  };
}
export function packetIv(header: Uint8Array): Uint8Array {
  const iv = new Uint8Array(12);
  iv.set(header.subarray(53, 61), 4);
  return iv;
}
export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}
