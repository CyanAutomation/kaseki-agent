import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const patcher = path.resolve(process.cwd(), 'scripts/patch-image-dependency-bundles.mjs');

function createPackage(root: string, relativePath: string, name: string, version: string, marker?: string) {
  const packagePath = path.join(root, relativePath);
  mkdirSync(packagePath, { recursive: true });
  writeFileSync(path.join(packagePath, 'package.json'), JSON.stringify({ name, version }));
  if (marker) writeFileSync(path.join(packagePath, 'replacement.txt'), marker);
}

describe('image bundled dependency patching', () => {
  test('replaces affected copies with pinned packages and leaves fixed copies alone', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kaseki-bundle-patch-'));
    const sources = path.join(root, 'sources');
    const targets = path.join(root, 'targets');

    try {
      createPackage(sources, 'brace-expansion', 'brace-expansion', '5.0.12', 'brace-fixed');
      createPackage(sources, 'brace-expansion-v1', 'brace-expansion', '1.1.21', 'brace-one-fixed');
      createPackage(sources, 'brace-expansion-v2', 'brace-expansion', '2.1.7', 'brace-two-fixed');
      createPackage(sources, 'undici-v6', 'undici', '6.29.1', 'undici-six-fixed');
      createPackage(sources, 'undici-v7', 'undici', '7.30.1', 'undici-seven-fixed');
      createPackage(sources, 'undici', 'undici', '8.12.3', 'undici-eight-fixed');

      createPackage(targets, 'npm/node_modules/brace-expansion', 'brace-expansion', '5.0.9', 'old-brace');
      createPackage(targets, 'npm/node_modules/brace-expansion-v1', 'brace-expansion', '1.1.20', 'old-brace-one');
      createPackage(targets, 'npm/node_modules/brace-expansion-v2', 'brace-expansion', '2.1.6', 'old-brace-two');
      createPackage(targets, 'npm/node_modules/undici', 'undici', '6.28.0', 'old-undici-six');
      createPackage(targets, '@semantic-release/github/node_modules/undici', 'undici', '7.30.0', 'old-undici-seven');
      createPackage(targets, '@earendil-works/pi-coding-agent/node_modules/brace-expansion', 'brace-expansion', '5.0.9');
      createPackage(targets, '@earendil-works/pi-coding-agent/node_modules/undici', 'undici', '8.12.2', 'old-undici-eight');
      createPackage(targets, 'already-safe/node_modules/undici', 'undici', '7.30.1', 'keep-safe');

      execFileSync('node', [patcher, sources, targets], { encoding: 'utf8' });

      expect(JSON.parse(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion/package.json'), 'utf8')).version).toBe('5.0.12');
      expect(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion/replacement.txt'), 'utf8')).toBe('brace-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion-v1/package.json'), 'utf8')).version).toBe('1.1.21');
      expect(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion-v1/replacement.txt'), 'utf8')).toBe('brace-one-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion-v2/package.json'), 'utf8')).version).toBe('2.1.7');
      expect(readFileSync(path.join(targets, 'npm/node_modules/brace-expansion-v2/replacement.txt'), 'utf8')).toBe('brace-two-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, 'npm/node_modules/undici/package.json'), 'utf8')).version).toBe('6.29.1');
      expect(readFileSync(path.join(targets, 'npm/node_modules/undici/replacement.txt'), 'utf8')).toBe('undici-six-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, '@semantic-release/github/node_modules/undici/package.json'), 'utf8')).version).toBe('7.30.1');
      expect(readFileSync(path.join(targets, '@semantic-release/github/node_modules/undici/replacement.txt'), 'utf8')).toBe('undici-seven-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, '@earendil-works/pi-coding-agent/node_modules/undici/package.json'), 'utf8')).version).toBe('8.12.3');
      expect(readFileSync(path.join(targets, '@earendil-works/pi-coding-agent/node_modules/undici/replacement.txt'), 'utf8')).toBe('undici-eight-fixed');
      expect(JSON.parse(readFileSync(path.join(targets, 'already-safe/node_modules/undici/package.json'), 'utf8')).version).toBe('7.30.1');
      expect(readFileSync(path.join(targets, 'already-safe/node_modules/undici/replacement.txt'), 'utf8')).toBe('keep-safe');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('replaces tar 7 only in npm bundles, including the semantic-release copy', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kaseki-tar-patch-'));
    const sources = path.join(root, 'sources');
    const globalModules = path.join(root, 'global');
    const appModules = path.join(root, 'app');
    try {
      createPackage(sources, 'tar', 'tar', '8.1.3', 'tar-fixed');
      const locations = [
        [globalModules, 'npm'],
        [appModules, 'npm'],
        [appModules, 'semantic-release/node_modules/npm'],
      ];
      for (const [target, npm] of locations) {
        for (const file of [
          'package.json',
          'lib/commands/stage/download.js',
          'lib/utils/tar.js',
          'node_modules/libnpmdiff/lib/tarball.js',
          'node_modules/libnpmdiff/lib/untar.js',
          'node_modules/pacote/lib/dir.js',
          'node_modules/pacote/lib/fetcher.js',
          'node_modules/pacote/lib/util/tar-create-options.js',
        ]) {
          const destination = path.join(target, npm, file);
          mkdirSync(path.dirname(destination), { recursive: true });
          cpSync(path.resolve('node_modules/npm', file), destination);
        }
        createPackage(target, path.join(npm, 'node_modules/tar'), 'tar', '7.5.22', 'tar-old');
      }
      execFileSync('node', [patcher, sources, globalModules, appModules], { encoding: 'utf8' });
      for (const [target, npm] of locations) {
        expect(readFileSync(path.join(target, npm, 'node_modules/tar/replacement.txt'), 'utf8')).toBe('tar-fixed');
      }

      createPackage(appModules, 'other', 'other', '1.0.0');
      createPackage(appModules, 'other/node_modules/tar', 'tar', '7.5.22', 'untouched');
      try {
        execFileSync('node', [patcher, sources, appModules], { encoding: 'utf8', stdio: 'pipe' });
        throw new Error('Expected the patcher to refuse a major upgrade outside npm');
      } catch (error) {
        expect((error as NodeJS.ErrnoException & { stderr?: string }).stderr).toContain('outside the npm bundle');
      }
      expect(readFileSync(path.join(appModules, 'other/node_modules/tar/replacement.txt'), 'utf8')).toBe('untouched');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('fails closed when a vulnerable brace-expansion 3.x copy has no same-major fix', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'kaseki-bundle-patch-'));
    const sources = path.join(root, 'sources');
    const targets = path.join(root, 'targets');

    try {
      createPackage(sources, 'brace-expansion', 'brace-expansion', '5.0.12');
      createPackage(targets, 'legacy/node_modules/brace-expansion', 'brace-expansion', '3.0.8');

      let error: NodeJS.ErrnoException & { stderr?: Buffer } | undefined;
      try {
        execFileSync('node', [patcher, sources, targets], { encoding: 'utf8' });
      } catch (caught) {
        error = caught as NodeJS.ErrnoException & { stderr?: Buffer };
      }

      expect(error?.stderr?.toString()).toContain('brace-expansion@3.0.8 has no patched 3.x source');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
