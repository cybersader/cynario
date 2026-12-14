import { zipSync, type Zippable } from 'fflate';
import { canonicalJson, jsonValue } from './canonicalJson';
import { createIncrementalSha256 } from './crypto/incrementalSha256';
import { createDeterministicZipMtime } from './zipMtime';

const encoder = new TextEncoder();

export interface AiTextFile<Role extends string = string> {
  path: string;
  mediaType: string;
  role: Role;
  text: string;
  bytes: number;
  sha256: string;
}

export type AiTextFileDescriptor<Role extends string = string> = Pick<
  AiTextFile<Role>,
  'path' | 'mediaType' | 'role' | 'bytes' | 'sha256'
>;

async function sha256Hex(text: string): Promise<string> {
  const hasher = await createIncrementalSha256();
  hasher.update(encoder.encode(text));
  return hasher.digestHex();
}

export async function createAiTextFile<Role extends string>(
  path: string,
  mediaType: string,
  role: Role,
  text: string
): Promise<AiTextFile<Role>> {
  return {
    path,
    mediaType,
    role,
    text,
    bytes: encoder.encode(text).byteLength,
    sha256: await sha256Hex(text),
  };
}

export function aiTextFileDescriptor<Role extends string>(
  file: AiTextFile<Role>
): AiTextFileDescriptor<Role> {
  const { path, mediaType, role, bytes, sha256 } = file;
  return { path, mediaType, role, bytes, sha256 };
}

export async function createAiPayloadFingerprint(value: unknown): Promise<`sha256-${string}`> {
  return `sha256-${await sha256Hex(canonicalJson(jsonValue(value)))}`;
}

/** Deterministic, key-sorted, pretty JSON for human-facing package members. */
export function prettyCanonicalJson(value: unknown): string {
  const sortValue = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sortValue);
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input as Record<string, unknown>)
          .sort()
          .map((key) => [key, sortValue((input as Record<string, unknown>)[key])])
      );
    }
    return input;
  };

  return `${JSON.stringify(sortValue(jsonValue(value)), null, 2)}\n`;
}

export function deterministicAiTextZip(files: readonly AiTextFile[]): Uint8Array {
  const members: Zippable = {};
  for (const file of [...files].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  )) {
    members[file.path] = [encoder.encode(file.text), { mtime: createDeterministicZipMtime() }];
  }
  return zipSync(members, { level: 6, mtime: createDeterministicZipMtime() });
}

export async function writeAiTextFilesDirectory(
  files: readonly AiTextFile[],
  directory: FileSystemDirectoryHandle,
  invalidPathMessage = 'AI package contains an invalid file path.'
): Promise<void> {
  for (const member of files) {
    const segments = member.path.split('/');
    const filename = segments.pop();
    if (!filename) throw new Error(invalidPathMessage);
    let target = directory;
    for (const segment of segments) {
      target = await target.getDirectoryHandle(segment, { create: true });
    }
    const handle = await target.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(member.text);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => undefined);
      throw error;
    }
  }
}
