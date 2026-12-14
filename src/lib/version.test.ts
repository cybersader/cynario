import { describe, it, expect } from 'vitest';
import {
  parseChannel,
  channelBadge,
  siteReleaseLabel,
  version,
  commitHash,
  fullVersion,
} from './version';

describe('parseChannel', () => {
  it('reads alpha from a SemVer prerelease tag', () => {
    expect(parseChannel('0.9.0-alpha.1')).toBe('alpha');
    expect(parseChannel('1.2.3-alpha')).toBe('alpha');
  });

  it('reads beta from a SemVer prerelease tag', () => {
    expect(parseChannel('0.9.0-beta.1')).toBe('beta');
    expect(parseChannel('1.0.0-beta.42')).toBe('beta');
  });

  it('reads rc from a SemVer prerelease tag', () => {
    expect(parseChannel('1.0.0-rc.1')).toBe('rc');
  });

  it('treats a plain version (no prerelease) as stable', () => {
    expect(parseChannel('1.0.0')).toBe('stable');
    expect(parseChannel('0.9.0')).toBe('stable');
  });

  it('fails soft to stable on garbage / empty / non-string input', () => {
    expect(parseChannel('')).toBe('stable');
    expect(parseChannel('not-a-version')).toBe('stable');
    expect(parseChannel('0.9.0-nightly.7')).toBe('stable'); // unknown channel word
    // @ts-expect-error — exercising the non-string guard
    expect(parseChannel(undefined)).toBe('stable');
    // @ts-expect-error — exercising the non-string guard
    expect(parseChannel(null)).toBe('stable');
  });
});

describe('channelBadge', () => {
  it('returns the channel word for prerelease versions', () => {
    expect(channelBadge('0.9.0-alpha.1')).toBe('alpha');
    expect(channelBadge('0.9.0-beta.1')).toBe('beta');
  });

  it('returns null on a stable release (no badge)', () => {
    expect(channelBadge('1.0.0')).toBeNull();
  });

  it('defaults to the current build version when called with no argument', () => {
    // The badge the header/toolbar render is exactly channelBadge(version),
    // so the default-arg path must agree with the parsed current version.
    expect(channelBadge()).toBe(channelBadge(version));
  });
});

describe('siteReleaseLabel', () => {
  it('maps each prerelease channel to its public header label', () => {
    expect(siteReleaseLabel('0.9.0-alpha.1')).toBe('Early access');
    expect(siteReleaseLabel('0.9.0-beta.1')).toBe('Beta');
    expect(siteReleaseLabel('1.0.0-rc.1')).toBe('Release candidate');
  });

  it('returns null on stable releases and matches version by default', () => {
    expect(siteReleaseLabel('1.0.0')).toBeNull();
    expect(siteReleaseLabel()).toBe(siteReleaseLabel(version));
  });
});

describe('build-time exports', () => {
  it('exposes a version + commit hash (dev fallbacks under vitest)', () => {
    // vitest does not run Vite `define`, so these resolve to their dev fallbacks.
    expect(typeof version).toBe('string');
    expect(version.length).toBeGreaterThan(0);
    expect(typeof commitHash).toBe('string');
    expect(commitHash.length).toBeGreaterThan(0);
  });

  it('composes the About-line string', () => {
    expect(fullVersion).toBe(`v${version} (${commitHash})`);
  });
});
