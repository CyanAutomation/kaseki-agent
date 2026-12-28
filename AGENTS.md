# Repository Instructions

Kaseki Agent schedules coding tasks through a REST API and runs them in
disposable Docker workers. The TypeScript CLI submits and monitors runs; Bash
and Docker scripts configure hosts and execute worker phases.

## Where to look

- [README](README.md) — product overview and entry points.
- [Documentation index](docs/INDEX.md) — current guides, references, and design notes.
- [Contributing guide](CONTRIBUTING.md) — contribution workflow and review standards.
- `src/` — TypeScript API, CLI, configuration, and run orchestration.
- `scripts/`, `Dockerfile`, and `docker-compose.yml` — host setup and container behavior.
- `.agents/skills/` — agent-facing operational knowledge.
- `.agents/skills/README.md` — skill index and maintenance guidance. The repository does not define an automatic keyword registry; consult a skill when the task matches its scope.
- [Markdown inventory](docs/internal/MARKDOWN_INVENTORY.md) — documentation roles and locations.

Check the implementation and its tests before changing a behavior description.
The active deployment guide is [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); dated
reports and superseded guides are under `docs/archive/`.

## Development

Use Node.js 26 or later and install dependencies with `npm ci`. The standard
checks are:

```bash
npm run check
npm test
```

`npm run check` runs type checking, linting, and local Markdown-link checks.
`npm test` builds the project and runs the unit suite. For a focused change,
run the relevant test first and add regression coverage before fixing the
behavior.

For workflow or documentation-checker changes, also run:

```bash
npm run test:markdown-links
npm run test:workflows
```

The root `package.json` and lockfile pin the actual Fallow CLI to 4.0.1. A pinned workflow action version does not update this CLI. Before committing TypeScript changes, stage the intended change and run the existing lockfile-installed Fallow executable:

```bash
./node_modules/.bin/fallow audit --staged --gate new-only --production-health --max-crap 30 --fail-on-findings
```

Fix or explain new findings; report the exit status and any limitations. Inherited findings are context, and exit 2 is an audit execution error, not a pass. The advisory PR job verifies the checked-out PR head and requires exactly one full SHA from `git merge-base --all` before invoking the existing `npm run health:changed` wrapper. Existing health reporting, required checks, security tests and release validation remain unchanged.


Before pushing or declaring the PR ready, also audit the full proposed PR delta (including previously committed changes), using the same installed tool and scope. Set `TARGET_BRANCH` to the actual PR target branch before running the commands (for example, `main`). Refresh the target branch and obtain its merge base with your branch; from the repository root run:

```sh
: "${TARGET_BRANCH:?Set TARGET_BRANCH to the actual PR target branch}" &&
  git fetch --no-tags origin "refs/heads/$TARGET_BRANCH" &&
  base=$(git merge-base HEAD FETCH_HEAD) &&
  ./node_modules/.bin/fallow audit --base "$base" --gate new-only --production-health --max-crap 30 --fail-on-findings
```

Do not confuse a successful staged audit with a clean full-PR audit. Report the actual verdict (clean, warnings, introduced findings, or execution error), distinguishing new findings from inherited findings. Fix or explain new findings without weakening tests or adding broad suppressions; if the target or audit cannot be resolved, report that limitation instead of claiming a pass. CI validates audit execution and retains a validated, bounded structured audit summary JSON in the PR workflow artifact for seven days. Valid findings remain advisory; a green job alone does not prove a clean audit. Review the bounded introduced/worsened preview plus the JSON, and fix or explain the actionable findings in the PR. Failures to install, resolve the comparison, run the audit or retain its report are unverified, not a pass.

## Documentation

- Keep product setup and operation guidance in `docs/` and link it from
  `docs/INDEX.md`.
- Keep project history in `docs/archive/`; do not present dated snapshots as
  current product instructions.
- Keep agent skills, GitHub templates, and script templates beside the tools
  that consume them.
- Update `docs/internal/MARKDOWN_INVENTORY.md` whenever Markdown files move or
  their role changes.
- `npm run check:markdown-links` checks all tracked Markdown files by default.
- Environment variable names and defaults must agree with the implementation
  and [the environment reference](docs/ENV_VARS.md).

## Operational accuracy

- The guided Docker Compose deployment supports Debian 12/13 and 64-bit
  Raspberry Pi OS; see [the quick start](docs/QUICK_START.md).
- The API mounts the Docker socket to launch workers. Treat API bearer tokens
  as host-administrator credentials.
- `/ready` reports API startup and does not test gateway credentials or model
  availability.
- Coding inference uses the configured OpenAI-compatible gateway. OpenRouter
  credentials are optional for evaluation stages.
- Never put real credentials in source, docs, logs, command examples, or test
  fixtures. Use clearly fake values in tests.

## Programmatic capability parity

- Every meaningful user-visible data read or domain action should have a documented, typed, tested programmatic equivalent where appropriate. Keep UI, CLI, and API callers on shared domain logic and existing validation and authorization.
- Keep task-admission, retry, validation, and publication policy local; use the authenticated Senku service for typed workflow decisions.
- Treat API bearer tokens as host-administrator credentials. Preserve the existing authorized control-plane and host boundary for Docker operations, and keep worker credentials isolated. Do not weaken authorization or expose privileged operations outside the existing trust boundary.
- New features should demonstrate parity or document a concise rationale; do not add endpoints for presentation-only behavior.
