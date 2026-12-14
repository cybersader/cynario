import type {
  AudienceHostTuple,
  AudienceInviteParts,
  AudiencePacketHeader,
  AudienceRequestTuple,
} from './types';
import { AUDIENCE_LIMITS } from './types';
import {
  base64url,
  concatBytes,
  decodeHeader,
  decodeHostTuple,
  decodeRequest,
  encodeHeader,
  encodeHostTuple,
  encodeRequest,
  makeAudienceInvite,
  packetIv,
  utf8,
} from './codec';

export type AudienceCurrentCheck = () => boolean;
const always = () => true;
function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}
async function checked<T>(promise: Promise<T>, current: AudienceCurrentCheck): Promise<T> {
  const value = await promise;
  if (!current()) throw new Error('invalidated');
  return value;
}
export function randomAudienceBytes(
  size: number,
  platform: Crypto = globalThis.crypto
): Uint8Array {
  return platform.getRandomValues(new Uint8Array(size));
}
export async function deriveAudienceBits(
  parts: AudienceInviteParts,
  info: Uint8Array,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
): Promise<Uint8Array> {
  if (!current()) throw new Error('invalidated');
  const key = await checked(
    platform.subtle.importKey('raw', buffer(parts.capability), 'HKDF', false, ['deriveBits']),
    current
  );
  return new Uint8Array(
    await checked(
      platform.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: buffer(concatBytes(parts.session, parts.epoch)),
          info: buffer(info),
        },
        key,
        256
      ),
      current
    )
  );
}
export async function deriveAudienceTransportSeed(
  parts: AudienceInviteParts,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
): Promise<string> {
  return base64url(
    await deriveAudienceBits(
      parts,
      utf8.encode('cynario/audience/v1/transport\0'),
      platform,
      current
    )
  );
}
async function aesKey(
  parts: AudienceInviteParts,
  header: AudiencePacketHeader,
  platform: Crypto,
  current: AudienceCurrentCheck
): Promise<CryptoKey> {
  const bits = await deriveAudienceBits(
    parts,
    concatBytes(
      utf8.encode('cynario/audience/v1/aead\0'),
      new Uint8Array([header.role]),
      header.sender
    ),
    platform,
    current
  );
  try {
    return await checked(
      platform.subtle.importKey('raw', buffer(bits), 'AES-GCM', false, ['encrypt', 'decrypt']),
      current
    );
  } finally {
    bits.fill(0);
  }
}
function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}
function bindingMatches(header: AudiencePacketHeader, parts: AudienceInviteParts): boolean {
  return sameBytes(header.session, parts.session) && sameBytes(header.epoch, parts.epoch);
}
export async function createAudienceAuthority(
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
) {
  const keys = await checked(
    platform.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']),
    current
  );
  const publicKey = new Uint8Array(
    await checked(platform.subtle.exportKey('raw', keys.publicKey), current)
  );
  const parts: AudienceInviteParts = {
    session: randomAudienceBytes(16, platform),
    epoch: randomAudienceBytes(16, platform),
    capability: randomAudienceBytes(32, platform),
    publicKey,
  };
  return {
    parts,
    privateKey: keys.privateKey,
    invite: makeAudienceInvite(parts),
    sender: randomAudienceBytes(16, platform),
  };
}
export async function importAudienceVerificationKey(
  parts: AudienceInviteParts,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
): Promise<CryptoKey> {
  return checked(
    platform.subtle.importKey(
      'raw',
      buffer(parts.publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    ),
    current
  );
}
async function encrypt(
  parts: AudienceInviteParts,
  header: AudiencePacketHeader,
  plaintext: Uint8Array,
  platform: Crypto,
  current: AudienceCurrentCheck
): Promise<Uint8Array> {
  const bytes = encodeHeader(header);
  const key = await aesKey(parts, header, platform, current);
  const cipher = await checked(
    platform.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: buffer(packetIv(bytes)),
        additionalData: buffer(bytes),
        tagLength: 128,
      },
      key,
      buffer(plaintext)
    ),
    current
  );
  return concatBytes(bytes, new Uint8Array(cipher));
}
async function decrypt(
  parts: AudienceInviteParts,
  packet: Uint8Array,
  role: 0 | 1,
  platform: Crypto,
  current: AudienceCurrentCheck
): Promise<{ header: AudiencePacketHeader; plaintext: Uint8Array } | null> {
  const header = decodeHeader(packet);
  if (!header || header.role !== role || !bindingMatches(header, parts) || !current()) return null;
  try {
    const key = await aesKey(parts, header, platform, current);
    const plaintext = new Uint8Array(
      await checked(
        platform.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: buffer(packetIv(packet.subarray(0, 61))),
            additionalData: buffer(packet.subarray(0, 61)),
            tagLength: 128,
          },
          key,
          buffer(packet.subarray(61))
        ),
        current
      )
    );
    return { header, plaintext };
  } catch {
    return null;
  }
}
export async function sealAudienceRequest(
  parts: AudienceInviteParts,
  sender: Uint8Array,
  counter: bigint,
  value: AudienceRequestTuple,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
): Promise<Uint8Array> {
  return encrypt(
    parts,
    { role: 0, session: parts.session, epoch: parts.epoch, sender, counter },
    encodeRequest(value),
    platform,
    current
  );
}
export async function openAudienceRequest(
  parts: AudienceInviteParts,
  packet: Uint8Array,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
) {
  const opened = await decrypt(parts, packet, 0, platform, current);
  if (!opened || !current()) return null;
  const value = decodeRequest(opened.plaintext);
  return value ? { header: opened.header, value } : null;
}
export async function sealAudienceHostPacket(
  parts: AudienceInviteParts,
  privateKey: CryptoKey,
  sender: Uint8Array,
  counter: bigint,
  value: AudienceHostTuple,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
): Promise<Uint8Array> {
  const payload = encodeHostTuple(value);
  const header: AudiencePacketHeader = {
    role: 1,
    session: parts.session,
    epoch: parts.epoch,
    sender,
    counter,
  };
  const headerBytes = encodeHeader(header);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, payload.byteLength, false);
  const signature = new Uint8Array(
    await checked(
      platform.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        buffer(concatBytes(utf8.encode('cynario/audience/v1/sign\0'), headerBytes, length, payload))
      ),
      current
    )
  );
  if (signature.byteLength !== 64) throw new Error('invalid-signature');
  return encrypt(parts, header, concatBytes(length, payload, signature), platform, current);
}
export async function openAudienceHostPacket(
  parts: AudienceInviteParts,
  verificationKey: CryptoKey,
  packet: Uint8Array,
  platform: Crypto = globalThis.crypto,
  current: AudienceCurrentCheck = always
) {
  const opened = await decrypt(parts, packet, 1, platform, current);
  if (!opened || opened.plaintext.byteLength < 68 || !current()) return null;
  const plaintext = opened.plaintext;
  const size = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength).getUint32(
    0,
    false
  );
  if (size > AUDIENCE_LIMITS.payloadBytes || plaintext.byteLength !== size + 68) return null;
  try {
    const valid = await checked(
      platform.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verificationKey,
        buffer(plaintext.subarray(size + 4)),
        buffer(
          concatBytes(
            utf8.encode('cynario/audience/v1/sign\0'),
            packet.subarray(0, 61),
            plaintext.subarray(0, size + 4)
          )
        )
      ),
      current
    );
    if (!valid) return null;
    const value = decodeHostTuple(plaintext.subarray(4, size + 4));
    return value ? { header: opened.header, value } : null;
  } catch {
    return null;
  }
}
