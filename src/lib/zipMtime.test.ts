import { afterEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { createBoundedBlobByteSink, createProtectedPackageZipSink } from './protectedPackage';
import { createDeterministicZipMtime } from './zipMtime';

const originalTimezone = process.env.TZ;

afterEach(() => {
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
});

describe('deterministic ZIP timestamps', () => {
  it.each(['America/Los_Angeles', 'Pacific/Honolulu', 'Pacific/Kiritimati'])(
    'stays inside the DOS ZIP range in %s',
    (timezone) => {
      process.env.TZ = timezone;
      const timestamp = createDeterministicZipMtime();

      expect(timestamp.getFullYear()).toBe(1980);
      expect(timestamp.getMonth()).toBe(0);
      expect(timestamp.getDate()).toBe(1);
    }
  );

  it('writes a protected package west of UTC without crossing into 1979', async () => {
    process.env.TZ = 'America/Los_Angeles';
    const output = createBoundedBlobByteSink(1024 * 1024);
    const archive = createProtectedPackageZipSink(output);

    await archive.writeFile('index.json', new TextEncoder().encode('{"ok":true}'));
    await archive.close();

    const files = unzipSync(new Uint8Array(await output.getBlob().arrayBuffer()));
    expect(new TextDecoder().decode(files['index.json'])).toBe('{"ok":true}');
  });
});
