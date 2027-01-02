import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { artifactReport, classifyAudit, summarize } from './fallow-ci-report.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const packageLock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

test('Kaseki pins the root Fallow CLI and lockfile to the reviewed exact release', () => {
  assert.equal(packageJson.devDependencies.fallow, '4.0.1');
  assert.equal(packageLock.packages[''].devDependencies.fallow, '4.0.1');
  assert.equal(packageLock.packages['node_modules/fallow'].version, '4.0.1');
});

function runFallowDeadCode(fallow, cwd, files) {
  const args = [fallow, 'dead-code', ...files.flatMap(file => ['--file', file]), '--no-cache', '--format', 'json', '--quiet'];
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
}

function assertFallowDeadCodeResult(result, label) {
  assert.equal(result.error, undefined, `${label}: Fallow could not start: ${result.error?.message ?? ''}`);
  assert.equal(result.signal, null, `${label}: Fallow was terminated by ${result.signal}`);
  assert.ok(result.status === 0 || result.status === 1,
    `${label}: expected Fallow exit status 0 or 1, got ${result.status}; stderr: ${result.stderr}`);
  assert.ok(typeof result.stdout === 'string' && result.stdout.trim().length > 0,
    `${label}: Fallow did not emit a JSON report; stderr: ${result.stderr}`);

  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch (error) {
    assert.fail(`${label}: Fallow stdout was not valid JSON: ${error.message}; stderr: ${result.stderr}`);
  }
  assert.equal(report.kind, 'dead-code', `${label}: response kind must match the invoked command`);
  assert.equal(report.version, '4.0.1');
  assert.equal(report.protocol_version, 1);
  assert.equal(report.schema_version, 1);
  assert.equal(report.exit_code, result.status, `${label}: process and JSON exit codes must agree`);
  assert.ok(Array.isArray(report.findings), `${label}: report findings must be an array`);
  assert.ok(Number.isInteger(report.total_findings), `${label}: total_findings must be an integer`);
  assert.equal(report.total_findings, report.findings.length, `${label}: findings must match total_findings`);
  assert.equal(report.summary?.total_findings, report.findings.length, `${label}: summary must match findings`);
  assert.ok(report.gate_outcomes?.['error-severity-findings'], `${label}: missing error-severity gate outcome`);
  assert.ok(['pass', 'fail'].includes(report.gate_outcomes['error-severity-findings'].status),
    `${label}: invalid error-severity gate status`);
  assert.equal(result.status, report.gate_outcomes['error-severity-findings'].status === 'fail' ? 1 : 0,
    `${label}: process status must agree with the error-severity gate`);
  for (const finding of report.findings) {
    assert.equal(typeof finding.rule, 'string', `${label}: each finding needs a rule`);
    assert.equal(typeof finding.finding_id, 'string', `${label}: each finding needs an identity`);
    assert.equal(typeof finding.location?.path, 'string', `${label}: each finding needs a path`);
  }
  return report;
}

function collectTypeScriptImportClosure(rootFiles, repoRoot) {
  const compilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
  };
  const reachable = new Set();
  const pending = [...rootFiles];
  while (pending.length > 0) {
    const file = pending.pop();
    if (reachable.has(file)) continue;
    assert.ok(existsSync(file), `Fallow discovery root must exist: ${file}`);
    reachable.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const specifiers = [];
    const visit = node => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      } else if (ts.isCallExpression(node) && node.arguments.length > 0
        && ts.isStringLiteral(node.arguments[0])
        && (node.expression.kind === ts.SyntaxKind.ImportKeyword
          || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        specifiers.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);

    for (const specifier of specifiers) {
      const resolved = ts.resolveModuleName(specifier, file, compilerOptions, ts.sys)
        .resolvedModule?.resolvedFileName;
      if (!resolved || !/\.(?:[cm]?tsx?|[cm]?jsx?)$/i.test(resolved)) continue;
      const relativePath = relative(repoRoot, resolved);
      if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) continue;
      if (relativePath.startsWith(`node_modules${sep}`)) continue;
      pending.push(resolved);
    }
  }
  return reachable;
}

test('Fallow 4 validates Docker runtime discovery for installed commands', () => {
  const runtimeEntries = new Map([
    ['src/analyze-test-failures.ts', '/usr/local/bin/analyze-test-failures'],
    ['src/github-app-token.ts', '/usr/local/bin/github-app-token'],
    ['src/hashline-event-handler-cli.ts', '/usr/local/bin/kaseki-hashline-event-handler'],
    ['src/kaseki-report.ts', '/usr/local/bin/kaseki-report'],
    ['src/lib/validation-causality-analysis.ts', '/usr/local/bin/validation-causality-analysis'],
    ['src/pi-event-filter.ts', '/usr/local/bin/kaseki-pi-event-filter'],
    ['src/pi-progress-stream.ts', '/usr/local/bin/kaseki-pi-progress-stream'],
    ['src/pi-progress-summarizer.ts', '/usr/local/bin/pi-progress-summarizer.js'],
    ['src/run-scorecard.ts', '/usr/local/bin/kaseki-run-scorecard'],
    ['src/run-scorecard-markdown.ts', '/usr/local/bin/kaseki-run-scorecard-markdown'],
    ['src/validation-output-filter.ts', '/usr/local/bin/validation-output-filter'],
  ]);
  const dynamicRuntimeModules = new Map([
    ['src/event-aggregator.ts', '/usr/local/bin/event-aggregator.js'],
  ]);
  const marker = {
    file: 'src/pi-event-filter-helpers.ts',
    symbol: 'isProviderErrorRetryable',
  };
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const config = JSON.parse(readFileSync(new URL('../.fallowrc.json', import.meta.url), 'utf8'));
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const installedSources = new Map();
  const installPattern = /(?:install\s+-m\s+0755|ln\s+-sf)\s+(\/app\/(?:lib|dist|scripts)\/[^\s"\\]+\.js)\s+(\/usr\/local\/bin\/[^\s"\\]+)/g;
  for (const match of dockerfile.matchAll(installPattern)) {
    const source = match[1].replace(/^\/app\/(?:lib|dist|scripts)\//, '').replace(/\.js$/, '');
    const sourceRoots = match[1].startsWith('/app/lib/')
      ? ['src']
      : match[1].startsWith('/app/scripts/') ? ['scripts'] : ['src', 'scripts'];
    const sourcePath = sourceRoots.flatMap(root => ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
      .map(extension => `${root}/${source}${extension}`))
      .find(candidate => existsSync(join(repoRoot, candidate)));
    assert.ok(sourcePath, `Docker installs ${match[1]} but no matching source file exists`);
    installedSources.set(sourcePath, match[2]);
  }
  for (const [, dependencies] of dockerfile.matchAll(/github_app_helper_dependencies="([^"]+)"/g)) {
    for (const dependency of dependencies.split(/\s+/)) {
      const source = dependency.replace(/\.js$/, '');
      const sourcePath = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
        .map(extension => `src/${source}${extension}`).find(candidate => existsSync(join(repoRoot, candidate)));
      assert.ok(sourcePath, `Docker installs helper ${dependency} but no matching source exists`);
      installedSources.set(sourcePath, `/usr/local/bin/${dependency}`);
    }
  }

  for (const [entry, target] of runtimeEntries) {
    assert.ok(config.entry.includes(entry), `${entry} must be a Fallow runtime entry`);
    assert.equal(installedSources.get(entry), target, `${entry} must map to its Docker-installed executable`);
  }
  for (const [modulePath, target] of dynamicRuntimeModules) {
    assert.ok(config.dynamicallyLoaded.includes(modulePath), `${modulePath} must be marked dynamically loaded`);
    assert.equal(installedSources.get(modulePath), target, `${modulePath} must map to its Docker-installed support file`);
  }
  const discoveryRoots = [
    ...config.entry.filter(file => file.startsWith('src/') && !/[?*{}]/.test(file)),
    ...config.dynamicallyLoaded.filter(file => file.startsWith('src/') && !/[?*{}]/.test(file)),
  ].map(file => join(repoRoot, file));
  const reachableSources = collectTypeScriptImportClosure(discoveryRoots, repoRoot);
  for (const sourcePath of installedSources.keys()) {
    if (sourcePath.startsWith('scripts/')) {
      const coveredByEntry = config.entry.includes(sourcePath)
        || (sourcePath.endsWith('.ts') && config.entry.includes('scripts/**/*.ts'));
      assert.ok(coveredByEntry, `${sourcePath} must be covered by a Fallow scripts entry`);
      continue;
    }
    if (!sourcePath.endsWith('.ts') && !sourcePath.endsWith('.tsx')) {
      assert.ok(config.entry.includes(sourcePath), `${sourcePath} must be a direct Fallow entry`);
      continue;
    }
    assert.ok(reachableSources.has(join(repoRoot, sourcePath)),
      `Docker-installed ${sourcePath} must be reachable from a Fallow entry or dynamicallyLoaded root`);
  }

  const runtimeFiles = [...runtimeEntries.keys(), ...dynamicRuntimeModules.keys()];
  for (const file of [...runtimeFiles, marker.file]) {
    assert.ok(existsSync(join(repoRoot, file)), `${file} must exist and be passed to Fallow`);
  }
  const piFilterSource = readFileSync(join(repoRoot, 'src/pi-event-filter.ts'), 'utf8');
  assert.match(piFilterSource, /from ['"]\.\/pi-event-filter-helpers\.js['"]/, 'the positive finding marker must be in a configured entry’s import closure');

  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const actualReport = assertFallowDeadCodeResult(
    runFallowDeadCode(fallow, repoRoot, [...runtimeFiles, marker.file]),
    'configured Docker runtime paths');
  assert.ok(actualReport.entry_points?.sources?.manual_entry >= runtimeEntries.size,
    'the report must include the configured executable entry-point set');
  assert.ok(actualReport.entry_points?.sources?.dynamically_loaded >= dynamicRuntimeModules.size,
    'the report must include dynamically loaded runtime roots');
  assert.equal(actualReport.exit_code, 1, 'the known scoped error finding must retain the valid findings exit status');
  assert.ok(actualReport.total_findings > 0, 'the scoped report must contain findings from the requested files');
  assert.ok(actualReport.findings.some(finding =>
    finding.rule === 'unused-export' && finding.location.path === marker.file && finding.details?.export_name === marker.symbol),
  'the scoped report must include the known finding from the configured pi-event-filter import closure');
  for (const file of runtimeFiles) {
    assert.equal(actualReport.findings.some(finding =>
      finding.rule === 'unused-file' && finding.location.path === file), false, `${file} is a configured Docker runtime path`);
  }

});

test('Fallow 4 keeps entry and dynamic discovery distinct from a dead-file control', () => {
  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'fallow-entry-control-'));
  const path = name => join(dir, name);
  const controlFiles = ['src/external.ts', 'src/runtime-support.ts', 'src/unreachable.ts'];
  try {
    mkdirSync(path('src'));
    writeFileSync(path('package.json'), JSON.stringify({ name: 'fallow-entry-control', private: true, type: 'module' }));
    writeFileSync(path('.fallowrc.json'), JSON.stringify({
      entry: ['src/external.ts'],
      dynamicallyLoaded: ['src/runtime-support.ts'],
      rules: { 'unused-file': 'error' },
    }));
    writeFileSync(path('src/external.ts'), 'const externallyInvoked = true;\n');
    writeFileSync(path('src/runtime-support.ts'), 'const loadedAtRuntime = true;\n');

    const cleanReport = assertFallowDeadCodeResult(
      runFallowDeadCode(fallow, dir, controlFiles.slice(0, 2)), 'clean discovery control');
    assert.ok(cleanReport.entry_points?.sources?.manual_entry >= 1, 'the clean control must report its configured entry');
    assert.ok(cleanReport.entry_points?.sources?.dynamically_loaded >= 1, 'the clean control must report its dynamic root');
    assert.equal(cleanReport.total_findings, 0, 'entry and dynamically loaded files should remain reachable');

    writeFileSync(path('src/unreachable.ts'), 'const unreachable = true;\n');
    const controlReport = assertFallowDeadCodeResult(
      runFallowDeadCode(fallow, dir, controlFiles), 'unreachable-file control');
    assert.equal(controlReport.exit_code, 1, 'a real dead-file finding must produce the supported findings exit status');
    assert.ok(controlReport.findings.some(finding =>
      finding.rule === 'unused-file' && finding.location.path === 'src/unreachable.ts'));
    assert.equal(controlReport.findings.some(finding =>
      finding.rule === 'unused-file' && ['src/external.ts', 'src/runtime-support.ts'].includes(finding.location.path)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const sample = verdict => ({
  kind: 'audit', command: 'audit', version: '3.59.1', schema_version: 15, verdict,
  changed_files_count: 2, base_ref: base, head_sha: head.slice(0, 7),
  attribution: {
    gate: 'new-only',
    dead_code_introduced: 0, dead_code_inherited: 12,
    complexity_introduced: 0, complexity_inherited: 3,
    duplication_introduced: 0, duplication_inherited: 5,
    complexity_worsened: 1, diff_risk_introduced: 0,
  },
  gate_outcomes: { 'audit-verdict': { status: verdict, enforced: true } },
  dead_code: { schema_version: 13, workspace_diagnostics: [], total_issues: 0, summary: {} },
  complexity: { schema_version: 14, findings: [], summary: {}, vital_signs: {} },
  duplication: { schema_version: 10, clone_groups: [], stats: {} },
});

const sampleV4 = verdict => ({
  kind: 'audit', command: 'audit', protocol_version: 1, schema_version: 1,
  version: '4.0.1', verdict, exit_code: verdict === 'fail' ? 1 : 0,
  changed_files_count: 2, base_ref: base, head_sha: head.slice(0, 7),
  attribution: {
    gate: 'new-only',
    dead_code_introduced: 0, dead_code_inherited: 12,
    complexity_introduced: 0, complexity_inherited: 3,
    duplication_introduced: 0, duplication_inherited: 5,
    complexity_worsened: 1, diff_risk_introduced: 0,
  },
  gate_outcomes: { 'audit-verdict': { status: verdict, enforced: true } },
  dead_code: { schema_version: 1, summary: { total_findings: 0 }, findings: [] },
  health: { schema_version: 1, summary: { total_findings: 0 }, sections: ['complexity', 'vital-signs', 'css'], findings: [] },
  duplication: { schema_version: 1, summary: { total_findings: 0 }, findings: [] },
  architecture: { schema_version: 1, summary: { total_findings: 0 }, findings: [] },
  summary: { total_findings: 0, by_rule: {} }, skipped: [],
  workspace_diagnostics: [],
});

test('Fallow 4.0.1 audits require exact protocol, sections, version and exit agreement', () => {
  for (const [verdict, status, label] of [['pass', 0, 'Clean'], ['warn', 0, 'Warnings'], ['fail', 1, 'Introduced findings']]) {
    const result = classifyAudit(sampleV4(verdict), status, base, head, '4.0.1');
    assert.equal(result.label, label);
    assert.equal(result.exit, 0);
  }

  for (const report of [
    undefined,
    null,
    { ...sampleV4('pass'), version: '4.0.2' },
    { ...sampleV4('pass'), verdict: 'error' },
    { ...sampleV4('pass'), schema_version: 15 },
    { ...sampleV4('pass'), protocol_version: 2 },
    { ...sampleV4('pass'), dead_code: null },
    { ...sampleV4('pass'), health: undefined },
    { ...sampleV4('pass'), duplication: undefined },
    { ...sampleV4('pass'), architecture: undefined },
    { ...sampleV4('pass'), changed_files_count: 0 },
    { ...sampleV4('pass'), exit_code: 1 },
    { ...sampleV4('pass'), workspace_diagnostics: [{ kind: 'missing-node-modules', degrades_analysis: true }] },
    { ...sampleV4('pass'), workspace_diagnostics: null },
    { ...sampleV4('pass'), workspace_diagnostics: [{ kind: 'missing-message', path: '.' }] },
    { ...sampleV4('pass'), base_ref: 'c'.repeat(40) },
    { ...sampleV4('pass'), head_sha: 'c'.repeat(7) },
  ]) {
    const result = classifyAudit(report, 0, base, head, '4.0.1');
    assert.equal(result.exit, 2);
    assert.equal(result.label, 'Audit execution error');
  }
  assert.equal(classifyAudit({ ...sampleV4('pass'), workspace_diagnostics: undefined }, 0, base, head, '4.0.1').label, 'Clean');
});

test('Fallow 4 CSS follows the explicit styling profile and requires core health evidence', () => {
  const noCss = sampleV4('pass');
  noCss.health.sections = ['complexity', 'vital-signs'];
  assert.equal(classifyAudit(noCss, 0, base, head, '4.0.1', 'disabled').label, 'Clean');
  assert.equal(classifyAudit(noCss, 0, base, head, '4.0.1', 'enabled').exit, 2);

  for (const sections of [['vital-signs'], ['complexity'], []]) {
    const incomplete = sampleV4('pass');
    incomplete.health.sections = sections;
    assert.equal(classifyAudit(incomplete, 0, base, head, '4.0.1', 'disabled').exit, 2);
  }
});

test('Fallow 4 findings produce bounded safe identities for all configured analyses', () => {
  const report = sampleV4('fail');
  report.dead_code.findings = [{
    rule: 'unused-file', location: { path: 'src/unused.js' }, details: { introduced: true, excerpt: 'SECRET_FRAGMENT' },
  }];
  report.dead_code.summary.total_findings = 1;
  report.health.findings = [{
    rule: 'high-cognitive-complexity', location: { path: 'src/choose.js', line: 7 },
    details: { name: 'choose', path: 'src/choose.js', line: 7, introduced: false, attribution: 'worsened' },
  }];
  report.health.summary.total_findings = 1;
  report.duplication.findings = [{
    rule: 'code-duplication', details: {
      introduced: true,
      instances: [{ file: 'src/a.js', start_line: 4 }, { file: 'src/b.js', start_line: 8 }],
      fragment: 'SECRET_FRAGMENT',
    },
  }];
  report.duplication.summary.total_findings = 1;
  report.architecture.findings = [{
    rule: 'circular-dependency', location: { path: 'src/a.js', line: 2 },
    details: { path: 'src/a.js', introduced: true, raw: 'SECRET_FRAGMENT' },
  }];
  report.architecture.summary.total_findings = 1;
  report.summary.total_findings = 4;

  const result = classifyAudit(report, 1, base, head, '4.0.1');
  const artifact = artifactReport(result, base, head);
  assert.equal(artifact.adapter, 'fallow-4.0.1-protocol-1-schema-1');
  assert.equal(artifact.fallow_version, '4.0.1');
  assert.equal(artifact.source_protocol_version, 1);
  assert.equal(artifact.source_schema_version, 1);
  assert.ok(artifact.findings.some(finding => finding.kind === 'dead_code' && finding.path === 'src/unused.js'));
  assert.ok(artifact.findings.some(finding => finding.kind === 'complexity' && finding.attribution === 'worsened' && finding.name === 'choose'));
  assert.ok(artifact.findings.some(finding => finding.kind === 'duplication' && finding.locations[0].path === 'src/a.js'));
  assert.ok(artifact.findings.some(finding => finding.kind === 'architecture' && finding.rule === 'circular-dependency'));
  assert.match(summarize(result), /Architecture \| 1 \| 0/);
  assert.doesNotMatch(JSON.stringify(artifact), /SECRET_FRAGMENT/);
});

test('clean, warnings and introduced findings are distinct advisory outcomes', () => {
  for (const [verdict, status, label] of [['pass', 0, 'Clean'], ['warn', 0, 'Warnings'], ['fail', 1, 'Introduced findings']]) {
    const result = classifyAudit(sample(verdict), status, base, head);
    assert.equal(result.label, label);
    assert.equal(result.exit, 0);
    assert.match(summarize(result), /Dead code \| 0 \| 12/);
  }
});

test('runner errors, malformed/missing reports and mismatched verdicts fail visibly', () => {
  for (const [report, status, actualBase, actualHead] of [
    [sample('pass'), 2, base, head],
    [sample('pass'), 127, base, head],
    [undefined, 0, base, head],
    [null, 0, base, head],
    [{ verdict: 'pass' }, 0, base, head],
    [{ ...sample('pass'), schema_version: 16 }, 0, base, head],
    [sample('pass'), 1, base, head],
    [sample('fail'), 0, base, head],
    [sample('pass'), 0, 'c'.repeat(40), head],
    [sample('pass'), 0, base, 'c'.repeat(40)],
    [{ ...sample('pass'), attribution: { gate: 'all' } }, 0, base, head],
    [{ ...sample('pass'), attribution: { gate: 'new-only' } }, 0, base, head],
    [{ ...sample('pass'), attribution: undefined }, 0, base, head],
    [{ ...sample('pass'), attribution: null }, 0, base, head],
    [{ ...sample('pass'), attribution: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: null }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: null } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: {} } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'mystery', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'pass', enforced: 'false' } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'fail', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'skipped', enforced: true } } }, 0, base, head],
  ]) {
    const result = classifyAudit(report, status, actualBase, actualHead);
    assert.equal(result.exit, 2);
    assert.equal(result.label, 'Audit execution error');
  }
});

test('optional styling is shown as not reported, independently of a measured zero', () => {
  const report = sample('pass');
  assert.match(summarize(classifyAudit(report, 0, base, head)), /Styling \| Not reported \| Not reported/);
  report.attribution.styling_introduced = 0;
  assert.match(summarize(classifyAudit(report, 0, base, head)), /Styling \| 0 \| Not reported/);
});

test('known optional gate statuses permit explicitly unenforced or skipped outcomes', () => {
  const report = sample('pass');
  report.gate_outcomes.extra = { status: 'fail', enforced: false };
  report.gate_outcomes.skipped = { status: 'skipped', enforced: false };
  assert.equal(classifyAudit(report, 0, base, head).label, 'Clean');
});

test('degrading analysis diagnostics fail closed without blocking informational diagnostics', () => {
  const report = sample('pass');
  report.dead_code.workspace_diagnostics = [{ kind: 'boundaries-not-configured', path: '.fallowrc.json', message: 'No boundary rules configured.' }];
  assert.equal(classifyAudit(report, 0, base, head).exit, 0);
  report.dead_code.workspace_diagnostics.push({ kind: 'source-parse-degraded', path: 'src/a.js', message: 'Could not parse source.', degrades_analysis: true });
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
});

test('CLI keeps verdict on summary write failure and isolates raw JSON from workflow commands', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-report-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  try {
    // Real checkout, so the abbreviated SHA must uniquely resolve.
    const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const path = join(dir, 'audit.json');
    const report = { ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7),
      details: '##[error]untrusted diagnostic\n::error::untrusted diagnostic' };
    writeFileSync(path, JSON.stringify(report));
    // A directory cannot be appended to as a file, reliably including as root.
    const run = spawnSync(process.execPath, [script, path, '0', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /## Fallow: Clean/);
    assert.match(run.stdout, /::warning::Could not write Fallow job summary/);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const jsonStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', jsonStart);
    assert.ok(resume > jsonStart);
    assert.match(run.stdout.slice(jsonStart, resume), /untrusted diagnostic/);

    const error = spawnSync(process.execPath, [script, path, '2', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(error.status, 2, error.stderr);
    assert.match(error.stdout, /## Fallow: Audit execution error/);
    assert.match(error.stdout, /::error::Fallow exited with status 2/);

    // A matching prefix for a fictitious commit must not be considered valid.
    report.base_ref = base;
    report.head_sha = head.slice(0, 7);
    writeFileSync(path, JSON.stringify(report));
    const unresolved = spawnSync(process.execPath, [script, path, '0', base, head], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir } });
    assert.equal(unresolved.status, 2);
    assert.match(unresolved.stdout, /does not uniquely resolve/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI logs captured tool diagnostics with workflow commands disabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-diag-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const input = join(dir, 'audit.json');
  const output = join(dir, 'artifact.json');
  const diagnostics = join(dir, 'stderr.txt');
  const env = { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'test-summary.md') };
  try {
    writeFileSync(input, JSON.stringify({ ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7) }));
    writeFileSync(diagnostics, 'some message\n::error::untrusted diagnostic\n');
    const run = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, output, diagnostics], { encoding: 'utf8', env });
    assert.equal(run.status, 0);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const diagStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', diagStart);
    assert.ok(resume > diagStart);
    assert.match(run.stdout.slice(diagStart, resume), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(0, stop.index), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(resume), /::error::untrusted diagnostic/);
    const missing = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, join(dir, 'missing-output.json'), join(dir, 'missing-stderr')], { encoding: 'utf8', env });
    assert.equal(missing.status, 2);
    assert.equal(existsSync(join(dir, 'missing-output.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('structured artifact and examples are bounded, attributed, and command-safe', () => {
  const report = sample('warn');
  report.version = '3.59.1';
  report.complexity = { schema_version: 14, summary: {}, vital_signs: {}, findings: [
    { introduced: false, attribution: 'inherited', path: 'src/inherited.js', name: 'inherited' },
    { introduced: false, attribution: 'worsened', path: 'src/a.js', line: 4, name: 'f\n::error::bad`', raw: 'SECRET_FRAGMENT' },
    ...Array.from({ length: 210 }, (_, i) => ({ introduced: true, path: 'src/b.js', line: i + 1, name: 'newFn' + i })),
  ] };
  report.duplication = { schema_version: 10, stats: {}, clone_groups: [{ introduced: true, instances: [{ file: 'src/c.js', start_line: 3, fragment: 'SECRET_FRAGMENT' }] }] };
  report.dead_code = { schema_version: 13, total_issues: 1, summary: {}, workspace_diagnostics: [], unused_files: [{ introduced: true, path: 'src/unused.js', actions: ['SECRET_FRAGMENT'] }] };
  const result = classifyAudit(report, 0, base, head);
  const artifact = artifactReport(result, base, head);
  assert.equal(artifact.head_sha, head);
  assert.equal(artifact.fallow_version, '3.59.1');
  assert.equal(artifact.verdict, 'warn');
  assert.equal(artifact.findings.length, 200);
  assert.equal(artifact.findings_truncated, true);
  assert.equal(artifact.findings[0].attribution, 'worsened');
  assert.equal(artifact.findings[0].path, 'src/a.js');
  assert.doesNotMatch(JSON.stringify(artifact), /SECRET_FRAGMENT|::error::|src\/inherited/);
  const summary = summarize(result);
  assert.equal(summary.match(/^- (?:Worsened|Introduced) complexity:/gm).length, 10);
  assert.doesNotMatch(summary, /SECRET_FRAGMENT|::error::|src\/inherited/);
});

test('real locked Fallow audits verify clean, warnings, findings and execution errors in a disposable Git fixture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-real-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const expectedVersion = JSON.parse(readFileSync(new URL('../node_modules/fallow/package.json', import.meta.url), 'utf8')).version;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const path = name => join(dir, name);
  const env = { ...process.env, GITHUB_STEP_SUMMARY: path('summary.md') };
  const existing = [
    'function choose(x) {',
    ...Array.from({ length: 4 }, (_, i) => '  if (x === ' + i + ') return ' + i + ';'),
    '  return -1;',
    '}',
    'console.log(choose(Number(process.argv[2])));',
    '',
  ].join('\n');
  const commit = (name, source) => {
    writeFileSync(path('src/index.js'), source);
    git('add', 'src');
    git('commit', '-m', name);
    return git('rev-parse', 'HEAD');
  };
  const audit = ref => spawnSync(process.execPath,
    [fallow, 'audit', '--base', ref, '--gate', 'new-only', '--format', 'json'], { cwd: dir, encoding: 'utf8', env });
  const runReporter = (input, status, baseRef, headRef, artifact) =>
    spawnSync(process.execPath, [script, input, String(status), baseRef, headRef, artifact, '', expectedVersion, 'enabled'], { cwd: dir, encoding: 'utf8', env });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'Fallow fixture');
    mkdirSync(path('src'));
    mkdirSync(path('node_modules')); // no fixture dependencies
    writeFileSync(path('package.json'), JSON.stringify({ name: 'audit-fixture', private: true, type: 'module', main: 'src/index.js' }));
    writeFileSync(path('.fallowrc.json'), JSON.stringify({ entry: ['src/index.js'], health: { maxCognitive: 3, maxCyclomatic: 3 } }));
    git('add', 'package.json', '.fallowrc.json');
    const baseRef = commit('base', existing);

    const cases = [
      { label: 'clean', expected: 'pass', status: 0, source: existing.replace('console.log', 'console.info') },
      { label: 'warn', expected: 'warn', status: 0, source: existing.replace('  return -1;', '  if (x === 4) return 4;\n  return -1;') },
      { label: 'fail', expected: 'fail', status: 1, source: existing, orphan: true },
    ];
    for (const fixture of cases) {
      git('checkout', '--detach', baseRef);
      if (fixture.orphan) writeFileSync(path('src/unused.js'), 'export const unused = 1;\n');
      const headRef = commit(fixture.label, fixture.source);
      const run = audit(baseRef);
      assert.equal(run.status, fixture.status, run.stderr);
      const report = JSON.parse(run.stdout);
      assert.equal(report.verdict, fixture.expected);
      assert.equal(report.version, expectedVersion);
      const input = path(fixture.label + '.json');
      const output = path(fixture.label + '-artifact.json');
      writeFileSync(input, run.stdout);
      const classified = runReporter(input, run.status, baseRef, headRef, output);
      assert.equal(classified.status, 0, classified.stderr);
      const retained = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(retained.verdict, fixture.expected);
      assert.equal(retained.base_ref, baseRef);
      assert.equal(retained.head_sha, headRef);
      if (fixture.expected === 'warn') assert.ok(retained.findings.some(finding => finding.attribution === 'worsened' && finding.name === 'choose'));
      if (fixture.expected === 'fail') assert.ok(retained.findings.some(finding => finding.kind === 'dead_code' && finding.path === 'src/unused.js'));
      // Retention errors fail even when the underlying audit is valid.
      assert.equal(runReporter(input, run.status, baseRef, headRef, output).status, 2);
    }
    const invalid = audit('not-a-valid-ref');
    assert.equal(invalid.status, 2);
    const malformed = path('malformed.json');
    const invalidArtifact = path('invalid-artifact.json');
    writeFileSync(malformed, '{broken');
    assert.equal(runReporter(malformed, 0, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(runReporter(malformed, invalid.status, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(existsSync(invalidArtifact), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
