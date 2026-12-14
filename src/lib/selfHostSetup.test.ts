/**
 * Guided self-host setup — tests for the pure builder behind
 * `scripts/setup-self-host.mjs`. The interactive shell is a thin wrapper
 * around this module, so the real coverage lives here:
 *   1. The emitted config ROUND-TRIPS through the real `validateDeployConfig`
 *      byte-for-byte (never a divergent wizard-only schema).
 *   2. Field-level pre-checks reuse the exact same clamp rules the app
 *      enforces on load (no re-derived second schema).
 *   3. Each flavor emits the artifacts the design calls for, with the answers
 *      (port/image/mounts) actually reflected in the text.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDeployConfig } from './deployConfig';
import {
  DEFAULT_ANSWERS,
  buildRawConfig,
  buildSetup,
  buildComposeYaml,
  buildDockerRunScript,
  buildProxyComposeYaml,
  buildProxyCaddyfile,
  buildProxyEnvExample,
  buildTrueNasSheet,
  buildTrackerDockerfile,
  buildTrackerComposeYaml,
  buildTurnComposeYaml,
  buildTurnServerConf,
  buildRoomRelayDockerfile,
  buildRoomRelayComposeYaml,
  buildNextSteps,
  buildVerifyChecklist,
  checkProductName,
  checkAccent,
  checkLogoUrl,
  checkSourceUrl,
  checkSourceId,
  checkSourcePublicKey,
  checkTurnRealm,
  checkTurnUser,
  checkTurnPassword,
  checkRoomRelayAdmissionSecret,
  diffWarnings,
  toConfigJsonText,
  type SetupAnswers,
} from './selfHostSetup';

function answers(overrides: Partial<SetupAnswers> = {}): SetupAnswers {
  return { ...DEFAULT_ANSWERS, sources: [], ...overrides };
}

// ── field-level pre-checks reuse the real clamp rules ───────────────────────

describe('field pre-checks mirror deployConfig validation exactly', () => {
  it('accepts an empty product name (means "don\'t set one")', () => {
    expect(checkProductName('')).toBeNull();
  });

  it('rejects an HTML-looking product name', () => {
    expect(checkProductName('<script>')).not.toBeNull();
  });

  it('rejects an over-length product name', () => {
    expect(checkProductName('x'.repeat(121))).not.toBeNull();
  });

  it('accepts a well-formed accent, rejects raw CSS / out-of-range channels', () => {
    expect(checkAccent('13 150 233')).toBeNull();
    expect(checkAccent('red; } body { display:none')).not.toBeNull();
    expect(checkAccent('999 0 0')).not.toBeNull();
  });

  it('accepts root-relative and absolute http(s) logo URLs, rejects javascript: and //', () => {
    expect(checkLogoUrl('/brand/logo.svg')).toBeNull();
    expect(checkLogoUrl('https://cdn.acme.example/logo.svg')).toBeNull();
    expect(checkLogoUrl('javascript:alert(1)')).not.toBeNull();
    expect(checkLogoUrl('//evil.example/logo.svg')).not.toBeNull();
  });

  it('accepts an https source URL, rejects ftp and garbage', () => {
    expect(checkSourceUrl('https://intranet.example/index.json')).toBeNull();
    expect(checkSourceUrl('ftp://bad/index.json')).not.toBeNull();
    expect(checkSourceUrl('not a url')).not.toBeNull();
    expect(checkSourceUrl('')).not.toBeNull();
    expect(checkSourceUrl('http://intranet.example/protected.json', 'protected')).not.toBeNull();
    expect(checkSourceUrl('http://localhost:8080/protected.json', 'protected')).toBeNull();
  });

  it('accepts stable source IDs and rejects identity-changing typos', () => {
    expect(checkSourceId('acme-training')).toBeNull();
    expect(checkSourceId('0')).toBeNull();
    expect(checkSourceId('UPPER')).not.toBeNull();
    expect(checkSourceId('has/slash')).not.toBeNull();
    expect(checkSourceId('')).not.toBeNull();
  });

  it('accepts an optional Ed25519 publisher key and rejects malformed pins', () => {
    expect(checkSourcePublicKey('')).toBeNull();
    expect(checkSourcePublicKey('ab'.repeat(32))).toBeNull();
    expect(checkSourcePublicKey('not-a-key')).not.toBeNull();
  });
});

// ── raw config assembly + the round trip ────────────────────────────────────

describe('buildRawConfig + the real validateDeployConfig round trip', () => {
  it('default answers -> a valid config with explicit (non-default-shadowing) defaults/vocabulary', async () => {
    const raw = buildRawConfig(answers());
    const config = await validateDeployConfig(raw);
    expect(config).toEqual({
      defaults: { officialSourceEnabled: false, theme: 'dark' },
      vocabulary: { cynarioCuratedTags: true },
    });
  });

  it('a well-formed branding + url source round-trips losslessly', async () => {
    const a = answers({
      productName: 'Acme SecOps Trainer',
      accent: '13 150 233',
      logoUrl: '/brand/logo.svg',
      sources: [
        {
          kind: 'url',
          id: 'acme-training',
          url: 'https://intranet.example/index.json',
          name: 'Acme',
          trust: 'org',
        },
      ],
    });
    const result = await buildSetup(a);
    expect(result.warnings).toEqual([]);
    expect(result.config.branding).toEqual({
      productName: 'Acme SecOps Trainer',
      accent: '13 150 233',
      logoUrl: '/brand/logo.svg',
    });
    expect(result.config.sources).toHaveLength(1);
    expect(result.config.sources?.[0]).toMatchObject({
      type: 'url',
      id: 'acme-training',
      url: 'https://intranet.example/index.json',
      trust: 'org',
    });
  });

  it('a protected URL source round-trips its kind, publisher pin, and signature policy', async () => {
    const key = 'ab'.repeat(32);
    const result = await buildSetup(
      answers({
        sources: [
          {
            kind: 'url',
            url: 'https://intranet.example/protected.json',
            name: 'Protected Training',
            trust: 'org',
            sourceKind: 'protected',
            publicKey: key,
            integrityPolicy: 'signature-required',
          },
        ],
      })
    );
    expect(result.warnings).toEqual([]);
    expect(result.config.sources?.[0]).toMatchObject({
      sourceKind: 'protected',
      publicKey: key,
      integrityPolicy: 'signature-required',
    });

    const emitted = JSON.parse(result.configJson);
    expect(emitted.sources[0]).toMatchObject({
      sourceKind: 'protected',
      publicKey: key,
      integrityPolicy: 'signature-required',
    });
    expect(emitted.sources[0]).not.toHaveProperty('password');
    expect(emitted.sources[0]).not.toHaveProperty('rootKey');
    expect(await validateDeployConfig(emitted)).toMatchObject({
      sources: [
        expect.objectContaining({
          sourceKind: 'protected',
          publicKey: key,
          integrityPolicy: 'signature-required',
        }),
      ],
    });
  });

  it('an inline file-bundle source resolves to bundleText via the real gate', async () => {
    const bundle = { cynario: 'marketplace/1', entries: [{ id: 'a', title: 'A' }] };
    const a = answers({ sources: [{ kind: 'file', bundle, name: 'Starter Pack', trust: 'org' }] });
    const result = await buildSetup(a);
    expect(result.config.sources).toHaveLength(1);
    const src = result.config.sources?.[0] as { bundleText?: string };
    expect(JSON.parse(src.bundleText!)).toEqual(bundle);
  });

  it('curatedVocab:false emits vocabulary.cynarioCuratedTags:false', async () => {
    const result = await buildSetup(answers({ curatedVocab: false }));
    expect(result.config.vocabulary).toEqual({ cynarioCuratedTags: false });
  });

  it(
    'REGRESSION: a file source survives being written to disk and re-loaded — the ' +
      'emitted JSON carries `bundle`, never the internal `bundleText` cache',
    async () => {
      const bundle = { cynario: 'marketplace/1', entries: [{ id: 'a', title: 'A' }] };
      const a = answers({
        sources: [{ kind: 'file', bundle, name: 'Starter Pack', trust: 'org' }],
      });
      const result = await buildSetup(a);

      // What actually ships on disk must NOT contain the internal cache key...
      expect(result.configJson).not.toContain('bundleText');
      // ...and MUST contain the mountable shape a human would hand-author.
      expect(result.configJson).toContain('"bundle"');

      // The whole point: mount this exact text and reload it through the REAL
      // validator (simulating the app's boot-time fetch) — the source must
      // still be there, not silently dropped.
      const reloaded = await validateDeployConfig(JSON.parse(result.configJson));
      expect(reloaded?.sources).toHaveLength(1);
      const reloadedSrc = reloaded?.sources?.[0] as { bundleText?: string };
      expect(JSON.parse(reloadedSrc.bundleText!)).toEqual(bundle);
    }
  );

  it('REGRESSION: a url source also survives the on-disk round trip', async () => {
    const a = answers({
      sources: [
        { kind: 'url', url: 'https://intranet.example/index.json', name: 'Acme', trust: 'org' },
      ],
    });
    const result = await buildSetup(a);
    const reloaded = await validateDeployConfig(JSON.parse(result.configJson));
    expect(reloaded?.sources).toHaveLength(1);
    expect(reloaded?.sources?.[0]).toMatchObject({
      url: 'https://intranet.example/index.json',
      trust: 'org',
    });
  });
});

// ── diffWarnings — the round-trip safety net ────────────────────────────────

describe('diffWarnings — surfaces anything the real validator would drop', () => {
  it('no warnings when everything round-trips', () => {
    const raw = { branding: { productName: 'Acme' }, defaults: {}, vocabulary: {} };
    expect(diffWarnings(raw, { branding: { productName: 'Acme' } })).toEqual([]);
  });

  it('warns when branding.productName is present in raw but absent in the validated config', () => {
    const raw = { branding: { productName: '<bad>' } };
    const warnings = diffWarnings(raw, {});
    expect(warnings.some((w) => /product name/i.test(w))).toBe(true);
  });

  it('warns with a count when some sources were dropped', () => {
    const raw = {
      sources: [
        { type: 'url', url: 'https://ok/i.json' },
        { type: 'url', url: 'ftp://bad' },
      ],
    };
    const warnings = diffWarnings(raw, { sources: [{ type: 'url', url: 'https://ok/i.json' }] });
    expect(warnings.some((w) => /1 of 2 source/i.test(w))).toBe(true);
  });
});

// ── config JSON text ─────────────────────────────────────────────────────────

describe('toConfigJsonText', () => {
  it('carries a leading "//" documentation key and pretty-prints', () => {
    const text = toConfigJsonText({ defaults: { theme: 'dark' } });
    const parsed = JSON.parse(text);
    expect(typeof parsed['//']).toBe('string');
    expect(parsed.defaults).toEqual({ theme: 'dark' });
    expect(text.endsWith('\n')).toBe(true);
  });
});

// ── flavor-specific artifact builders ────────────────────────────────────────

describe('buildComposeYaml — compose flavor', () => {
  it('reflects the chosen port and image ref, mounts the config read-only', () => {
    const yaml = buildComposeYaml(answers({ port: 9090, imageRef: 'ghcr.io/x/y:1.2.3' }));
    expect(yaml).toContain("- '9090:80'");
    expect(yaml).toContain('image: ghcr.io/x/y:1.2.3');
    expect(yaml).toContain('./cynario.config.json:/usr/share/nginx/html/config.json:ro');
    expect(yaml).toContain('healthcheck:');
  });
});

describe('buildDockerRunScript — docker-run flavor', () => {
  it('emits a docker run one-liner with the port and config mount', () => {
    const script = buildDockerRunScript(answers({ port: 8081 }));
    expect(script).toMatch(/^#!\/usr\/bin\/env bash/);
    expect(script).toContain('docker run -d --name cynario');
    expect(script).toContain('-p "8081:80"');
    expect(script).toContain('cynario.config.json:/usr/share/nginx/html/config.json:ro');
  });
});

describe('buildProxyComposeYaml + buildProxyCaddyfile + buildProxyEnvExample — proxy-sso flavor', () => {
  it('publishes TLS only through Caddy; oauth2-proxy and Cynario stay internal', () => {
    const yaml = buildProxyComposeYaml(answers({ port: 443 }));
    expect(yaml).toContain('image: caddy:2.11.4-alpine');
    expect(yaml).toContain('image: quay.io/oauth2-proxy/oauth2-proxy:v7.15.3');
    expect(yaml).toContain("- '80:80'");
    expect(yaml).toContain("- '443:443'");
    expect(yaml).not.toContain('443:4180');
    expect(yaml).toMatch(/auth-proxy:[\s\S]*?expose:\s*\n\s*- '4180'/);
    expect(yaml).toMatch(/cynario:[\s\S]*?expose:\s*\n\s*- '80'/);
    expect(yaml).toContain('app:\n    internal: true');
    const authAndApp = yaml.slice(yaml.indexOf('\n  auth-proxy:'));
    expect(authAndApp).not.toContain("- '4180:4180'");
    expect(authAndApp).not.toContain("- '80:80'");
  });

  it('the Caddyfile forwards the public HTTPS origin to the internal auth proxy', () => {
    const caddyfile = buildProxyCaddyfile();
    expect(caddyfile).toContain('{$CYNARIO_HOSTNAME}');
    expect(caddyfile).toContain('reverse_proxy auth-proxy:4180');
  });

  it('the env example carries TLS/hostname placeholders and never a real secret', () => {
    const env = buildProxyEnvExample();
    expect(env).toContain('ACME_EMAIL=');
    expect(env).toContain('CYNARIO_HOSTNAME=');
    expect(env).toContain('OIDC_CLIENT_ID=');
    expect(env).toContain('OIDC_CLIENT_SECRET=');
    expect(env).not.toMatch(/[0-9a-f]{32}/); // no baked-in-looking secret value
  });
});

describe('buildTrueNasSheet — truenas flavor', () => {
  it('lists the custom-app form fields with the chosen port and image', () => {
    const sheet = buildTrueNasSheet(
      answers({ port: 30080, imageRef: 'ghcr.io/cybersader/cynario:0.9.0-alpha.1' })
    );
    expect(sheet).toContain('Image repository         ghcr.io/cybersader/cynario');
    expect(sheet).toContain('Image tag                0.9.0-alpha.1');
    expect(sheet).toContain('Host port               30080');
    expect(sheet).toContain('/usr/share/nginx/html/config.json');
  });
});

// ── buildSetup — per-flavor file sets ────────────────────────────────────────

describe('buildSetup — emits the right files per flavor', () => {
  it('compose: cynario.config.json + docker-compose.yml', async () => {
    const result = await buildSetup(answers({ flavor: 'compose' }));
    expect(Object.keys(result.files).sort()).toEqual(['cynario.config.json', 'docker-compose.yml']);
    expect(result.executableFiles).toEqual([]);
  });

  it('docker-run: cynario.config.json + an executable run-cynario.sh', async () => {
    const result = await buildSetup(answers({ flavor: 'docker-run' }));
    expect(Object.keys(result.files).sort()).toEqual(['cynario.config.json', 'run-cynario.sh']);
    expect(result.executableFiles).toEqual(['run-cynario.sh']);
  });

  it('proxy-sso: cynario.config.json + docker-compose.yml + .env.example', async () => {
    const result = await buildSetup(answers({ flavor: 'proxy-sso' }));
    expect(Object.keys(result.files).sort()).toEqual([
      '.env.example',
      'Caddyfile',
      'cynario.config.json',
      'docker-compose.yml',
    ]);
  });

  it('truenas: cynario.config.json + truenas-values.txt', async () => {
    const result = await buildSetup(answers({ flavor: 'truenas' }));
    expect(Object.keys(result.files).sort()).toEqual(['cynario.config.json', 'truenas-values.txt']);
  });
});

// ── next steps + verify checklist ────────────────────────────────────────────

describe('buildNextSteps', () => {
  it('compose points at `docker compose up -d`', () => {
    expect(buildNextSteps(answers({ flavor: 'compose' }))).toContain('docker compose up -d');
  });

  it('docker-run points at the generated script', () => {
    const steps = buildNextSteps(answers({ flavor: 'docker-run' }));
    expect(steps).toContain('chmod +x run-cynario.sh');
    expect(steps).toContain('./run-cynario.sh');
  });

  it('proxy-sso reminds to fill in .env before compose up', () => {
    const steps = buildNextSteps(answers({ flavor: 'proxy-sso' }));
    expect(steps.some((s) => s.includes('.env.example'))).toBe(true);
  });
});

describe('buildVerifyChecklist', () => {
  it('compose: checks localhost:<port>, headers, and config.json', () => {
    const checks = buildVerifyChecklist(answers({ flavor: 'compose', port: 8080 }));
    expect(checks[0].command).toContain('http://localhost:8080/');
    expect(checks[0].expect).toBe('200');
    expect(checks.some((c) => c.command?.includes('content-security-policy'))).toBe(true);
    expect(checks.some((c) => c.command?.includes('config.json'))).toBe(true);
  });

  it('truenas: checks the NAS placeholder host, not localhost', () => {
    const checks = buildVerifyChecklist(answers({ flavor: 'truenas', port: 30080 }));
    expect(checks[0].command).toContain('YOUR-TRUENAS-IP:30080');
  });

  it('proxy-sso: checks the https domain placeholder without a port', () => {
    const checks = buildVerifyChecklist(answers({ flavor: 'proxy-sso' }));
    expect(checks[0].command).toContain('https://YOUR-DOMAIN/');
  });
});

// ── optional relay add-ons — siblings, default off ──────────────────────────

describe('relay field pre-checks', () => {
  it('rejects an empty realm, accepts plain text', () => {
    expect(checkTurnRealm('')).not.toBeNull();
    expect(checkTurnRealm('acme.example')).toBeNull();
  });

  it('rejects a username with whitespace or the user:pass separator', () => {
    expect(checkTurnUser('cynario')).toBeNull();
    expect(checkTurnUser('cyn ario')).not.toBeNull();
    expect(checkTurnUser('cyn:ario')).not.toBeNull();
  });

  it('rejects a short password and one containing the coturn separator', () => {
    expect(checkTurnPassword('short')).not.toBeNull();
    expect(checkTurnPassword('a-perfectly-long-password')).toBeNull();
    expect(checkTurnPassword('has:a:colon:but:long-enough')).not.toBeNull();
  });
});

describe('buildTrackerDockerfile + buildTrackerComposeYaml', () => {
  it('the Dockerfile pins the exact package version and enables ws/http/stats', () => {
    const dockerfile = buildTrackerDockerfile();
    expect(dockerfile).toContain('bittorrent-tracker@11.2.3');
    expect(dockerfile).toContain('"--ws"');
    expect(dockerfile).toContain('"--http"');
    expect(dockerfile).toContain('"--stats"');
    expect(dockerfile).toContain('HEALTHCHECK');
  });

  it('the compose file reflects the chosen tracker port and builds Dockerfile.tracker', () => {
    const yaml = buildTrackerComposeYaml(answers({ trackerPort: 9001 }));
    expect(yaml).toContain("- '9001:8000'");
    expect(yaml).toContain('dockerfile: Dockerfile.tracker');
    expect(yaml).toContain('healthcheck:');
  });
});

describe('buildTurnComposeYaml + buildTurnServerConf', () => {
  const deniedPeerRanges = [
    '0.0.0.0-0.255.255.255',
    '10.0.0.0-10.255.255.255',
    '100.64.0.0-100.127.255.255',
    '127.0.0.0-127.255.255.255',
    '169.254.0.0-169.254.255.255',
    '172.16.0.0-172.31.255.255',
    '192.0.0.0-192.0.0.255',
    '192.168.0.0-192.168.255.255',
    '198.18.0.0-198.19.255.255',
    '224.0.0.0-255.255.255.255',
    '::1',
    'fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    'fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  ];

  it.each(deniedPeerRanges)('denies the peer address or range %s', (range) => {
    const conf = buildTurnServerConf(answers());
    expect(conf.split('\n')).toContain(`denied-peer-ip=${range}`);
  });

  it('blocks multicast and caps simultaneous allocations without implicit private exceptions', () => {
    const lines = buildTurnServerConf(answers()).split('\n');
    expect(lines).toContain('no-multicast-peers');
    expect(lines).toContain('total-quota=120');
    // One shared TURN account: a per-user quota would cap the whole site.
    expect(lines.some((line) => line.startsWith('user-quota='))).toBe(false);
    expect(lines.filter((line) => line.startsWith('denied-peer-ip='))).toHaveLength(13);
    expect(lines.some((line) => line.startsWith('allowed-peer-ip='))).toBe(false);
  });

  it('keeps every functional config line identical to the checked-in template', () => {
    // The pure builder does no filesystem IO. Diff its complete output against
    // the standalone operator template so peer restrictions and quotas cannot drift.
    const template = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../relays/turn/turnserver.conf.example'),
      'utf8'
    );
    const conf = buildTurnServerConf(
      answers({
        turnRealm: 'your-org.example',
        turnUser: 'cynario',
        turnPassword: 'CHANGE-ME-a-strong-password',
        turnExternalIp: 'YOUR.PUBLIC.IP.ADDRESS',
      })
    );
    const functionalLines = (text: string) =>
      text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
    expect(functionalLines(conf)).toEqual(functionalLines(template));
  });

  it('keeps the released coturn image identical in the generator, compose file and guide', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const sources = [
      buildTurnComposeYaml(),
      readFileSync(resolve(root, 'relays/turn/docker-compose.yml'), 'utf8'),
      readFileSync(
        resolve(root, 'docs-site/src/content/docs/guides/self-hosting/turn-server.mdx'),
        'utf8'
      ),
    ];
    for (const source of sources) {
      expect(source.match(/image: coturn\/coturn:\S+/g)).toEqual([
        'image: coturn/coturn:4.19.2-r0',
      ]);
    }
  });

  it('the compose file publishes 3478/5349 and the relay port range, mounts turnserver.conf', () => {
    const yaml = buildTurnComposeYaml();
    expect(yaml).toContain('coturn/coturn:4.19.2-r0');
    expect(yaml).toContain("- '3478:3478/udp'");
    expect(yaml).toContain("- '49160-49200:49160-49200/udp'");
    expect(yaml).toContain('./turnserver.conf:/etc/coturn/turnserver.conf:ro');
  });

  it('the conf carries the realm/user/password and a matching port range', () => {
    const conf = buildTurnServerConf(
      answers({
        turnRealm: 'acme.example',
        turnUser: 'cynario',
        turnPassword: 'a-strong-password-123',
      })
    );
    expect(conf).toContain('realm=acme.example');
    expect(conf).toContain('user=cynario:a-strong-password-123');
    expect(conf).toContain('min-port=49160');
    expect(conf).toContain('max-port=49200');
    expect(conf).toContain('lt-cred-mech');
  });

  it('without an external IP, the conf leaves an explicit commented-out placeholder (never silently blank)', () => {
    const conf = buildTurnServerConf(answers({ turnPassword: 'a-strong-password-123' }));
    expect(conf).toContain('# external-ip=YOUR.PUBLIC.IP.ADDRESS');
  });

  it('with an external IP set, the conf emits a real, uncommented external-ip line', () => {
    const conf = buildTurnServerConf(
      answers({ turnExternalIp: '203.0.113.5', turnPassword: 'a-strong-password-123' })
    );
    expect(conf).toContain('external-ip=203.0.113.5');
    expect(conf).not.toContain('# external-ip=203.0.113.5');
  });
});

describe('buildSetup — relay add-ons are opt-in and additive to every flavor', () => {
  it('neither add-on: no relay files appear', async () => {
    const result = await buildSetup(answers({ flavor: 'compose' }));
    expect(Object.keys(result.files)).not.toContain('docker-compose.tracker.yml');
    expect(Object.keys(result.files)).not.toContain('docker-compose.turn.yml');
  });

  it('withTracker: adds Dockerfile.tracker + docker-compose.tracker.yml alongside the app files', async () => {
    const result = await buildSetup(answers({ flavor: 'compose', withTracker: true }));
    expect(Object.keys(result.files).sort()).toEqual([
      'Dockerfile.tracker',
      'cynario.config.json',
      'docker-compose.tracker.yml',
      'docker-compose.yml',
    ]);
  });

  it('withTurn: adds docker-compose.turn.yml + turnserver.conf alongside the app files', async () => {
    const result = await buildSetup(
      answers({ flavor: 'docker-run', withTurn: true, turnPassword: 'a-strong-password-123' })
    );
    expect(Object.keys(result.files).sort()).toEqual([
      'cynario.config.json',
      'docker-compose.turn.yml',
      'run-cynario.sh',
      'turnserver.conf',
    ]);
  });

  it('next steps + verify checklist mention each enabled add-on, and stay silent when disabled', async () => {
    const withBoth = await buildSetup(
      answers({ withTracker: true, withTurn: true, turnPassword: 'a-strong-password-123' })
    );
    expect(withBoth.nextSteps.some((s) => s.includes('docker-compose.tracker.yml'))).toBe(true);
    expect(withBoth.nextSteps.some((s) => s.includes('docker-compose.turn.yml'))).toBe(true);
    expect(withBoth.verifyChecklist.some((c) => c.label.includes('tracker'))).toBe(true);
    expect(withBoth.verifyChecklist.some((c) => c.label.includes('TURN'))).toBe(true);

    const withNeither = await buildSetup(answers());
    expect(withNeither.nextSteps.some((s) => s.includes('tracker'))).toBe(false);
    expect(withNeither.verifyChecklist.some((c) => c.label.includes('TURN'))).toBe(false);
  });
});

describe('buildRawConfig / buildSetup — collab wiring emits trackerUrls/turn automatically', () => {
  it('neither add-on chosen → no collab key at all', async () => {
    const result = await buildSetup(answers());
    expect(result.config.collab).toBeUndefined();
    expect(result.configJson).not.toContain('"collab"');
  });

  it('withTracker (compose, no proxy TLS) → collab.trackerUrls uses ws:// + localhost + the chosen port', async () => {
    const result = await buildSetup(
      answers({ flavor: 'compose', withTracker: true, trackerPort: 9001 })
    );
    expect(result.config.collab?.trackerUrls).toEqual(['ws://localhost:9001']);
  });

  it('withTracker + tls: proxy → collab.trackerUrls upgrades to wss://', async () => {
    const result = await buildSetup(
      answers({ flavor: 'compose', tls: 'proxy', withTracker: true, trackerPort: 8000 })
    );
    expect(result.config.collab?.trackerUrls).toEqual(['wss://localhost:8000']);
  });

  it("withTracker on truenas/proxy-sso uses that flavor's host placeholder, not localhost", async () => {
    const truenas = await buildSetup(answers({ flavor: 'truenas', withTracker: true }));
    expect(truenas.config.collab?.trackerUrls).toEqual(['ws://YOUR-TRUENAS-IP:8000']);

    const proxySso = await buildSetup(answers({ flavor: 'proxy-sso', withTracker: true }));
    expect(proxySso.config.collab?.trackerUrls).toEqual(['wss://YOUR-DOMAIN:8000']);
  });

  it('withTurn without an external IP → the same placeholder turnserver.conf itself leaves commented', async () => {
    const result = await buildSetup(
      answers({
        flavor: 'compose',
        withTurn: true,
        turnUser: 'cynario',
        turnPassword: 'a-strong-password-123',
      })
    );
    expect(result.config.collab?.turn).toEqual({
      urls: ['turn:YOUR.PUBLIC.IP.ADDRESS:3478'],
      username: 'cynario',
      credential: 'a-strong-password-123',
    });
  });

  it('withTurn with a real external IP → collab.turn.urls carries it', async () => {
    const result = await buildSetup(
      answers({
        flavor: 'compose',
        withTurn: true,
        turnExternalIp: '203.0.113.5',
        turnUser: 'cynario',
        turnPassword: 'a-strong-password-123',
      })
    );
    expect(result.config.collab?.turn?.urls).toEqual(['turn:203.0.113.5:3478']);
  });

  it('both add-ons chosen → one collab object carries both, and it round-trips with zero warnings', async () => {
    const result = await buildSetup(
      answers({
        flavor: 'compose',
        withTracker: true,
        withTurn: true,
        turnExternalIp: '203.0.113.5',
        turnUser: 'cynario',
        turnPassword: 'a-strong-password-123',
      })
    );
    expect(result.config.collab?.trackerUrls).toEqual(['ws://localhost:8000']);
    expect(result.config.collab?.turn?.urls).toEqual(['turn:203.0.113.5:3478']);
    expect(result.warnings).toEqual([]);
    // Round-trips through the REAL validator with nothing dropped.
    const reValidated = await validateDeployConfig(JSON.parse(result.configJson));
    expect(reValidated?.collab).toEqual(result.config.collab);
  });

  it('nextSteps mention the config already points at each chosen relay', async () => {
    const result = await buildSetup(
      answers({ withTracker: true, withTurn: true, turnPassword: 'a-strong-password-123' })
    );
    expect(result.nextSteps.some((s) => s.includes('collab.trackerUrls'))).toBe(true);
    expect(result.nextSteps.some((s) => s.includes('collab.turn'))).toBe(true);
  });
});

// ── the boring relay (Excalidraw model) — an ALTERNATIVE to the tracker ────

describe('checkRoomRelayAdmissionSecret', () => {
  it('accepts an empty secret (means "no admission gate")', () => {
    expect(checkRoomRelayAdmissionSecret('')).toBeNull();
  });

  it('rejects a short secret, accepts a long one', () => {
    expect(checkRoomRelayAdmissionSecret('short')).not.toBeNull();
    expect(checkRoomRelayAdmissionSecret('a-perfectly-long-secret')).toBeNull();
  });
});

describe('buildRoomRelayDockerfile + buildRoomRelayComposeYaml', () => {
  it('the Dockerfile pins the Bun base image, copies server.mjs, runs non-root, ships a healthcheck', () => {
    const dockerfile = buildRoomRelayDockerfile();
    expect(dockerfile).toContain('FROM oven/bun:1.3.11-alpine');
    expect(dockerfile).toContain('COPY server.mjs ./server.mjs');
    expect(dockerfile).toContain('USER relay');
    expect(dockerfile).toContain('HEALTHCHECK');
    expect(dockerfile).toContain('ENTRYPOINT ["bun", "server.mjs"]');
  });

  it("the Dockerfile's functional lines match the repo's own relays/room-relay/Dockerfile exactly (comments may differ, behavior must not)", () => {
    const real = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../relays/room-relay/Dockerfile'),
      'utf8'
    );
    const strip = (text: string) =>
      text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
    expect(strip(buildRoomRelayDockerfile())).toEqual(strip(real));
  });

  it('the compose file reflects the chosen port, builds Dockerfile.room-relay, and is read-only', () => {
    const yaml = buildRoomRelayComposeYaml(answers({ roomRelayPort: 9091 }));
    expect(yaml).toContain("- '9091:8787'");
    expect(yaml).toContain('dockerfile: Dockerfile.room-relay');
    expect(yaml).toContain('read_only: true');
    expect(yaml).toContain('healthcheck:');
    expect(yaml).not.toContain('ROOM_RELAY_ADMISSION_SECRET'); // no secret set → no line at all
  });

  it('an admission secret, if set, is carried into the compose environment', () => {
    const yaml = buildRoomRelayComposeYaml(
      answers({ withRoomRelay: true, roomRelayAdmissionSecret: 'a-perfectly-long-secret' })
    );
    expect(yaml).toContain("ROOM_RELAY_ADMISSION_SECRET: 'a-perfectly-long-secret'");
  });
});

describe('buildSetup — withRoomRelay emits Dockerfile.room-relay + compose + copies the real server.mjs', () => {
  it('adds the three room-relay artifacts alongside the app files, and none of the tracker/turn ones', async () => {
    const result = await buildSetup(answers({ flavor: 'compose', withRoomRelay: true }));
    expect(Object.keys(result.files).sort()).toEqual([
      'Dockerfile.room-relay',
      'cynario.config.json',
      'docker-compose.room-relay.yml',
      'docker-compose.yml',
    ]);
    expect(result.copyFiles).toEqual({ 'server.mjs': 'relays/room-relay/server.mjs' });
  });

  it('disabled → no room-relay files and no copyFiles entries', async () => {
    const result = await buildSetup(answers({ flavor: 'compose' }));
    expect(Object.keys(result.files)).not.toContain('Dockerfile.room-relay');
    expect(result.copyFiles).toEqual({});
  });

  it('collab.relayUrl is wired automatically (ws:// on compose, wss:// behind a proxy)', async () => {
    const plain = await buildSetup(
      answers({ flavor: 'compose', withRoomRelay: true, roomRelayPort: 9091 })
    );
    expect(plain.config.collab?.relayUrl).toBe('ws://localhost:9091');

    const behindProxy = await buildSetup(
      answers({ flavor: 'compose', tls: 'proxy', withRoomRelay: true, roomRelayPort: 9091 })
    );
    expect(behindProxy.config.collab?.relayUrl).toBe('wss://localhost:9091');
  });

  it('an admission secret round-trips into collab.relayToken', async () => {
    const result = await buildSetup(
      answers({
        withRoomRelay: true,
        roomRelayAdmissionSecret: 'a-perfectly-long-secret',
      })
    );
    expect(result.config.collab?.relayToken).toBe('a-perfectly-long-secret');
  });

  it('choosing BOTH the tracker and the room relay warns that the relay wins precedence', async () => {
    const result = await buildSetup(
      answers({ withTracker: true, withRoomRelay: true, trackerPort: 8000, roomRelayPort: 8787 })
    );
    expect(result.config.collab?.trackerUrls).toBeDefined();
    expect(result.config.collab?.relayUrl).toBeDefined();
    expect(result.warnings.some((w) => w.includes('room relay wins'))).toBe(true);
    expect(result.nextSteps.some((s) => s.includes('precedence over the signaling tracker'))).toBe(
      true
    );
  });

  it('nextSteps + verifyChecklist mention the room relay only when chosen', async () => {
    const withRelay = await buildSetup(answers({ withRoomRelay: true, roomRelayPort: 8787 }));
    expect(withRelay.nextSteps.some((s) => s.includes('docker-compose.room-relay.yml'))).toBe(true);
    expect(withRelay.nextSteps.some((s) => s.includes('collab.relayUrl'))).toBe(true);
    expect(withRelay.verifyChecklist.some((c) => c.label.includes('boring relay'))).toBe(true);

    const without = await buildSetup(answers());
    expect(without.nextSteps.some((s) => s.includes('room-relay'))).toBe(false);
    expect(without.verifyChecklist.some((c) => c.label.includes('boring relay'))).toBe(false);
  });
});
