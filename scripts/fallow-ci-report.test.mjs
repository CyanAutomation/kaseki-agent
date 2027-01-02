import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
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

test('Fallow 4 keeps Docker runtime entries reachable without hiding a dead-file control', () => {
  const entries = [
    'src/analyze-test-failures.ts',
    'src/github-app-token.ts',
    'src/hashline-event-handler-cli.ts',
    'src/kaseki-report.ts',
    'src/lib/validation-causality-analysis.ts',
    'src/pi-event-filter.ts',
    'src/pi-progress-stream.ts',
    'src/pi-progress-summarizer.ts',
    'src/run-scorecard.ts',
    'src/run-scorecard-markdown.ts',
    'src/validation-output-filter.ts',
  ];
  const dynamicRuntimeModules = ['src/event-aggregator.ts'];
  const config = JSON.parse(readFileSync(new URL('../.fallowrc.json', import.meta.url), 'utf8'));
  for (const entry of entries) {
    assert.ok(config.entry.includes(entry), `${entry} must be a runtime entry because Docker installs it`);
  }
  for (const modulePath of dynamicRuntimeModules) {
    assert.ok(config.dynamicallyLoaded.includes(modulePath), `${modulePath} is installed as a Pi runtime support module`);
  }

  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const actual = spawnSync(process.execPath,
    [fallow, 'dead-code', ...[...entries, ...dynamicRuntimeModules].flatMap(entry => ['--file', entry]), '--no-cache', '--format', 'json', '--quiet'],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' });
  assert.notEqual(actual.status, 2, actual.stderr);
  const actualReport = JSON.parse(actual.stdout);
  assert.equal(actualReport.version, '4.0.1');
  assert.equal(actualReport.protocol_version, 1);
  assert.equal(actualReport.schema_version, 1);
  for (const entry of [...entries, ...dynamicRuntimeModules]) {
    assert.equal(actualReport.findings.some(finding =>
      finding.rule === 'unused-file' && finding.location.path === entry), false, `${entry} is an externally installed runtime entry`);
  }

  const dir = mkdtempSync(join(tmpdir(), 'fallow-entry-control-'));
  const path = name => join(dir, name);
  try {
    mkdirSync(path('src'));
    writeFileSync(path('package.json'), JSON.stringify({ name: 'fallow-entry-control', private: true, type: 'module' }));
    writeFileSync(path('.fallowrc.json'), JSON.stringify({
      entry: ['src/external.ts'],
      rules: { 'unused-file': 'error' },
    }));
    writeFileSync(path('src/external.ts'), 'const externallyInvoked = true;\n');
    writeFileSync(path('src/unreachable.ts'), 'const unreachable = true;\n');

    const control = spawnSync(process.execPath,
      [fallow, 'dead-code', '--no-cache', '--format', 'json', '--quiet'],
      { cwd: dir, encoding: 'utf8' });
    assert.equal(control.status, 1, control.stderr);
    const controlReport = JSON.parse(control.stdout);
    assert.equal(controlReport.version, '4.0.1');
    assert.equal(controlReport.protocol_version, 1);
    assert.equal(controlReport.schema_version, 1);
    assert.ok(controlReport.findings.some(finding =>
      finding.rule === 'unused-file' && finding.location.path === 'src/unreachable.ts'));
    assert.equal(controlReport.findings.some(finding =>
      finding.rule === 'unused-file' && finding.location.path === 'src/external.ts'), false);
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
