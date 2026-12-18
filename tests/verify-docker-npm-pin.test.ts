import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import semver from 'semver';

const fixturesDir = path.resolve(process.cwd(), 'tests/fixtures/docker-package-metadata');
const rootLockPath = path.resolve(process.cwd(), 'package-lock.json');
const toolchainManifestPath = path.resolve(process.cwd(), 'docker/image-toolchain/package.json');
const toolchainLockPath = path.resolve(process.cwd(), 'docker/image-toolchain/package-lock.json');

const fixture = (name: string) => JSON.parse(readFileSync(
  path.join(fixturesDir, `${name}.json`),
  'utf8',
));
const textFixture = (name: string) => readFileSync(
  path.join(fixturesDir, `${name}.txt`),
  'utf8',
);
// Deliberately independent of the versions installed in the released image.
const selectorFixture = {
  dependencies: {
    '@earendil-works/pi-coding-agent': '9.8.7',
    '@earendil-works/pi-server': '1.1.0',
    'brace-expansion': '5.1.4',
    'brace-expansion-v1': 'npm:brace-expansion@1.1.21',
    'brace-expansion-v2': 'npm:brace-expansion@2.1.7',
    'bun': '2.3.4',
    'npm': '12.3.4',
    'undici': '8.14.1',
    'undici-v6': 'npm:undici@6.29.1',
    'undici-v7': 'npm:undici@7.30.1',
  },
  overrides: {
    'brace-expansion': '5.1.4',
    npm: { 'brace-expansion': '5.0.12', undici: '6.29.1' },
    '@earendil-works/pi-coding-agent': { 'brace-expansion': '5.0.12', undici: '8.12.3' },
    '@earendil-works/pi-server': { 'brace-expansion': '5.0.12', undici: '8.12.3' },
  },
};
const pin = { name: 'example', selector: 'example@1.2.3' };
const verifierModuleUrl = pathToFileURL(path.resolve(process.cwd(), 'scripts/verify-docker-npm-pin.mjs')).href;

function runVerifier(action: string, payload: unknown): string {
  const runner = `
import { extractImageToolchainSelectors, queryRegistryMetadata, verifyDockerPackagePins, verifyPackageMetadata } from ${JSON.stringify(verifierModuleUrl)};
const action = process.argv[1];
const payload = JSON.parse(process.argv[2]);
try {
  let result = null;
  if (action === 'extract') result = extractImageToolchainSelectors(payload.manifest);
  if (action === 'verify') result = verifyPackageMetadata(payload.pin, payload.metadata, { allowMissingNodeEngine: payload.allowMissingNodeEngine });
  if (action === 'verifyPins') {
    const originalLog = console.log;
    console.log = () => {};
    try {
      const queried = [];
      verifyDockerPackagePins(payload.manifest, (selector) => {
        queried.push(selector);
        const version = selector.slice(selector.lastIndexOf('@') + 1);
        return selector.startsWith('bun@') ? { version } : { version, engines: { node: '>=26' } };
      });
      result = queried;
    } finally {
      console.log = originalLog;
    }
  }
  if (action === 'query') result = queryRegistryMetadata(payload.selector, () => payload.output);
  if (action === 'queryError') {
    result = queryRegistryMetadata(payload.selector, () => {
      const err = new Error('command failed');
      err.stderr = Buffer.from(payload.stderr);
      throw err;
    });
  }
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, message: error instanceof Error ? error.message : String(error) }));
}
`;
  return execFileSync('node', ['--input-type=module', '-e', runner, action, JSON.stringify(payload)], { encoding: 'utf8' }).trim();
}

describe('Docker global package registry verification', () => {
  test('keeps every root lockfile proxy-addr copy on the patched release', () => {
    const lock = JSON.parse(readFileSync(rootLockPath, 'utf8')) as {
      packages: Record<string, { version?: string }>;
    };
    const proxyAddrCopies = Object.entries(lock.packages)
      .filter(([packagePath]) => packagePath === 'node_modules/proxy-addr' || packagePath.endsWith('/node_modules/proxy-addr'));

    expect(proxyAddrCopies.length).toBeGreaterThan(0);
    expect(proxyAddrCopies.every(([, pkg]) => semver.gte(pkg.version ?? '0.0.0', '2.0.8'))).toBe(true);
  });

  test('keeps root lockfile brace-expansion 5.x copies on the patched release', () => {
    const lock = JSON.parse(readFileSync(rootLockPath, 'utf8')) as {
      packages: Record<string, { version?: string }>;
    };
    const braceExpansionCopies = Object.entries(lock.packages)
      .filter(([path, pkg]) => path.includes('brace-expansion') && pkg.version?.startsWith('5.'));

    expect(braceExpansionCopies.length).toBeGreaterThan(0);
    expect(braceExpansionCopies.every(([, pkg]) => pkg.version === '5.0.12')).toBe(true);
  });

  test('keeps root lockfile handlebars on the patched release', () => {
    const lock = JSON.parse(readFileSync(rootLockPath, 'utf8')) as {
      packages: Record<string, { version?: string }>;
    };

    expect(lock.packages['node_modules/handlebars']?.version).toBe('4.7.10');
  });

  test('extracts exact direct, scoped and aliased selectors from a synthetic manifest', () => {
    const manifest = selectorFixture;
    const response = JSON.parse(runVerifier('extract', { manifest })) as { ok: boolean; result: unknown };
    expect(response.ok).toBe(true);
    expect(response.result).toEqual([
      { name: 'bun', selector: 'bun@2.3.4' },
      { name: 'npm', selector: 'npm@12.3.4' },
      { name: '@earendil-works/pi-coding-agent', selector: '@earendil-works/pi-coding-agent@9.8.7' },
      { name: '@earendil-works/pi-server', selector: '@earendil-works/pi-server@1.1.0' },
      { name: 'undici', selector: 'undici@8.14.1' },
      { name: 'undici-v6', selector: 'undici@6.29.1' },
      { name: 'undici-v7', selector: 'undici@7.30.1' },
      { name: 'brace-expansion', selector: 'brace-expansion@5.1.4' },
      { name: 'brace-expansion-v1', selector: 'brace-expansion@1.1.21' },
      { name: 'brace-expansion-v2', selector: 'brace-expansion@2.1.7' },
    ]);
  });

  test('keeps the reviewed production image toolchain overrides', () => {
    const manifest = JSON.parse(readFileSync(toolchainManifestPath, 'utf8'));
    expect(manifest.overrides).toEqual({
      'brace-expansion': manifest.dependencies['brace-expansion'],
      'cross-spawn': '7.1.2',
      'minimatch@^11.0.0': '11.0.10',
      'ws@^8.0.0': '8.23.1',
      npm: { 'brace-expansion': '5.0.12', undici: '6.29.1' },
      '@earendil-works/pi-coding-agent': { 'brace-expansion': '5.0.12', undici: '8.12.3' },
      '@earendil-works/pi-server': { 'brace-expansion': '5.0.12', undici: '8.12.3' },
    });
  });

  test('locks patched replacement sources for nested dependency repair', () => {
    const lock = JSON.parse(readFileSync(toolchainLockPath, 'utf8')) as {
      packages: Record<string, { version?: string; dependencies?: Record<string, string> }>;
    };
    const manifest = JSON.parse(readFileSync(toolchainManifestPath, 'utf8'));
    const response = JSON.parse(runVerifier('extract', { manifest })) as {
      ok: boolean;
      result: Array<{ name: string; selector: string }>;
    };
    expect(response.ok).toBe(true);
    for (const [name, pin] of Object.entries(manifest.dependencies) as Array<[string, string]>) {
      expect(lock.packages['']?.dependencies?.[name]).toBe(pin);
    }
    for (const { name, selector } of response.result) {
      expect(lock.packages[`node_modules/${name}`]?.version).toBe(selector.slice(selector.lastIndexOf('@') + 1));
    }
    const selectedBraceExpansion = manifest.dependencies['brace-expansion'];
    expect(lock.packages['node_modules/brace-expansion']?.version).toBe(selectedBraceExpansion);
    expect(lock.packages['']?.dependencies?.['brace-expansion']).toBe(selectedBraceExpansion);
    expect(lock.packages['node_modules/undici']?.version).toBe('8.14.1');
    expect(lock.packages['node_modules/undici-v6']?.version).toBe('6.29.1');
    expect(lock.packages['node_modules/undici-v7']?.version).toBe('7.30.1');
    expect(lock.packages['node_modules/brace-expansion-v1']?.version).toBe('1.1.21');
    expect(lock.packages['node_modules/brace-expansion-v2']?.version).toBe('2.1.7');
    expect(lock.packages['node_modules/npm/node_modules/brace-expansion']?.version).toBe('5.0.12');
    // npm ships its own undici copy in the npm tarball; the Docker build replaces it from undici-v6.
    expect(lock.packages['node_modules/npm/node_modules/undici']?.version).toBe('6.29.1');
    expect(lock.packages['node_modules/brace-expansion-v3']).toBeUndefined();
  });

  test.each([
    ['5.1.5', '5.1.5', true],
    ['5.1.4', '5.1.3', false],
    ['5.1.3', '5.1.3', false],
    ['5.1.5-beta.1', '5.1.5-beta.1', false],
    ['6.0.0', '6.0.0', false],
    ['^5.1.4', '^5.1.4', false],
  ])('handles the brace-expansion compatibility policy for %s / %s', (version, override, ok) => {
    const manifest = JSON.parse(readFileSync(toolchainManifestPath, 'utf8'));
    manifest.dependencies['brace-expansion'] = version;
    manifest.overrides['brace-expansion'] = override;
    expect(JSON.parse(runVerifier('extract', { manifest })).ok).toBe(ok);
  });

  test('accepts published metadata with an exact version and compatible engine', () => {
    const response = JSON.parse(runVerifier('verify', { pin, metadata: fixture('published') })) as { ok: boolean };
    expect(response.ok).toBe(true);
  });

  test('accepts exact registry metadata for legacy brace-expansion with no engine declaration', () => {
    const response = JSON.parse(runVerifier('verify', {
      pin: { name: 'brace-expansion-v1', selector: 'brace-expansion@1.1.21' },
      metadata: { version: '1.1.21' },
      allowMissingNodeEngine: true,
    })) as { ok: boolean };
    expect(response.ok).toBe(true);
  });

  test('accepts the Bun runtime pin when its package metadata omits a Node engine range', () => {
    const response = JSON.parse(runVerifier('verifyPins', { manifest: selectorFixture })) as { ok: boolean; result: string[] };

    expect(response.ok).toBe(true);
    expect(response.result).toContain('bun@2.3.4');
  });

  test('normalizes npm metadata that only reports a version', () => {
    const response = JSON.parse(runVerifier('query', {
      selector: 'brace-expansion@1.1.21',
      output: JSON.stringify('1.1.21'),
    })) as { ok: boolean; result: unknown };
    expect(response).toEqual({ ok: true, result: { version: '1.1.21' } });
  });

  test('identifies a missing selector when npm reports ETARGET', () => {
    const response = JSON.parse(runVerifier('queryError', {
      selector: pin.selector,
      stderr: textFixture('etarget'),
    })) as { ok: boolean; message: string };
    expect(response.ok).toBe(false);
    expect(response.message).toMatch(/Registry metadata unavailable for example@1\.2\.3:.*ETARGET/s);
  });

  test('rejects a registry response for a different version', () => {
    const response = JSON.parse(runVerifier('verify', { pin, metadata: fixture('mismatched') })) as { ok: boolean; message: string };
    expect(response.ok).toBe(false);
    expect(response.message).toBe('Registry returned 1.2.4 for example@1.2.3; expected exactly 1.2.3');
  });

  test('rejects an incompatible Node engine range', () => {
    const response = JSON.parse(runVerifier('verify', { pin, metadata: fixture('incompatible-engine') })) as { ok: boolean; message: string };
    expect(response.ok).toBe(false);
    expect(response.message).toBe('example@1.2.3 is incompatible with Node 26 (engines.node=^22)');
  });
});
