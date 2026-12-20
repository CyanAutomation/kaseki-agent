/** @jest-environment ./tests/support/web-console-jest-environment.cjs */
/* global Document, HTMLDialogElement, HTMLTextAreaElement, HTMLSelectElement */
// Contract: docs/API.md#trigger-a-run
import type { JSDOM as JSDOMInstance } from 'jsdom';
import { getWebConsoleResponse } from './kaseki-api-web';

const { JSDOM, VirtualConsole } = (globalThis as typeof globalThis & {
  webConsoleJsdom: typeof import('jsdom');
}).webConsoleJsdom;

type FetchInit = {
  method?: string;
  headers?: unknown;
  body?: unknown;
};

type FetchCall = {
  path: string;
  init?: FetchInit;
};

type MockResponse = {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
};

type FetchHandler = (path: string, init?: FetchInit) => MockResponse | Promise<MockResponse>;
type RouteResponse = MockResponse | Promise<MockResponse> | FetchHandler;
type RouteResponses = Record<string, RouteResponse>;

const openDoms: JSDOMInstance[] = [];

async function fetchConsole(path = '/'): Promise<{ response: Response; body: string }> {
  const { status, headers, body } = getWebConsoleResponse(path);
  return {
    response: new Response(status === 204 ? null : body, { status, headers }),
    body,
  };
}

function createJsonResponse(payload: unknown, status = 200, responseHeaders: Record<string, string> = {}): MockResponse {
  const contentType = Object.entries(responseHeaders)
    .find(([headerName]) => headerName.toLowerCase() === 'content-type')?.[1] || 'application/json';
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => name.toLowerCase() === 'content-type'
        ? contentType
        : Object.entries(responseHeaders).find(([headerName]) => headerName.toLowerCase() === name.toLowerCase())?.[1] || null,
    },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

function createTextResponse(payload: string, status = 200, contentType = 'text/plain'): MockResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => name.toLowerCase() === 'content-type' ? contentType : null },
    json: async () => { throw new SyntaxError('Unexpected non-whitespace character after JSON'); },
    text: async () => payload,
  };
}

async function renderConsole(options: {
  storedToken?: string;
  storedRecentRepos?: string[];
  closedByPropertyStub?: boolean;
  fetchHandler?: (path: string, init?: FetchInit) => MockResponse | Promise<MockResponse>;
} = {}) {
  const { body } = await fetchConsole('/');
  const calls: FetchCall[] = [];
  const fetchMock = jest.fn(async (path: string, init?: FetchInit) => {
    calls.push({ path, init });
    if (options.fetchHandler) return options.fetchHandler(path, init);
    return createJsonResponse({ status: 'ok' });
  });
  const dom = new JSDOM(body, {
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    url: 'https://console.test/ui',
    beforeParse(window) {
      const dialogInvokers = new WeakMap<HTMLDialogElement, HTMLElement | null>();
      window.HTMLDialogElement.prototype.showModal = function showModalMock() {
        dialogInvokers.set(this, this.ownerDocument.activeElement as HTMLElement | null);
        this.setAttribute('open', '');
        this.querySelector<HTMLElement>('[autofocus]')?.focus();
      };
      window.HTMLDialogElement.prototype.close = function closeMock() {
        if (!this.open) return;
        this.removeAttribute('open');
        this.dispatchEvent(new window.Event('close'));
        dialogInvokers.get(this)?.focus();
        dialogInvokers.delete(this);
      };
      if (options.closedByPropertyStub) {
        Object.defineProperty(window.HTMLDialogElement.prototype, 'closedBy', {
          configurable: true,
          get: () => 'any',
        });
      }
      if (options.storedToken) {
        window.sessionStorage.setItem('kasekiApiToken', options.storedToken);
      }
      if (options.storedRecentRepos) {
        window.sessionStorage.setItem('kasekiRecentRepos', JSON.stringify(options.storedRecentRepos));
      }
      window.fetch = fetchMock as unknown as typeof window.fetch;
      window.confirm = () => true;
    },
  });
  openDoms.push(dom);

  await waitFor(dom.window.document, () => expect(dom.window.document.querySelector('#header-status')).not.toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 0));
  calls.length = 0;
  fetchMock.mockClear();
  return { dom, document: dom.window.document, calls, fetchMock };
}

afterEach(() => {
  while (openDoms.length > 0) {
    const dom = openDoms.pop();
    (dom?.window as unknown as { __kasekiDispose?: () => void }).__kasekiDispose?.();
    dom?.window.close();
  }
});

async function waitFor(document: Document, assertion: () => void | Promise<void>): Promise<void> {
  const Observer = document.defaultView?.MutationObserver;

  return new Promise<void>((resolve, reject) => {
    let lastError: unknown;
    let checking = false;
    let settled = false;
    let observer: { disconnect(): void } | undefined;

    const finish = (complete: () => void): void => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      clearTimeout(timeout);
      complete();
    };

    const timeout = setTimeout(() => {
      finish(() => reject(lastError ?? new Error('Timed out waiting for the expected console state')));
    }, 1000);

    const check = async (): Promise<void> => {
      if (settled || checking) return;
      checking = true;
      try {
        await assertion();
        finish(resolve);
      } catch (error) {
        lastError = error;
      } finally {
        checking = false;
      }
    };

    if (Observer && document.documentElement) {
      observer = new Observer(() => { void check(); });
      observer.observe(document.documentElement, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    void check();
  });
}

test('waitFor observes the document supplied by its caller', async () => {
  const dom = new JSDOM('<div id="state"></div>');
  const document = dom.window.document;
  try {
    const waiting = waitFor(document, () => expect(document.querySelector('#state')?.textContent).toBe('ready'));
    void Promise.resolve().then(() => { document.querySelector('#state')!.textContent = 'ready'; });
    await waiting;
  } finally {
    dom.window.close();
  }
});

function click(element: Element | null): void {
  if (!element) throw new Error('Element is null');
  const view = element.ownerDocument.defaultView;
  if (!view) throw new Error('Element has no defaultView');
  element.dispatchEvent(new view.MouseEvent('click', { bubbles: true }));
}

function change(input: HTMLInputElement, value: string): void {
  input.value = value;
  const view = input.ownerDocument.defaultView;
  if (!view) throw new Error('Input has no defaultView');
  input.dispatchEvent(new view.Event('change', { bubbles: true }));
}

function input(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  element.value = value;
  const view = element.ownerDocument.defaultView;
  if (!view) throw new Error('Element has no defaultView');
  element.dispatchEvent(new view.Event('input', { bubbles: true }));
  element.dispatchEvent(new view.Event('change', { bubbles: true }));
}

function routeResponses(routes: RouteResponses, fallback: MockResponse = createJsonResponse({})): FetchHandler {
  return (path, init) => {
    const route = routes[path];
    if (typeof route === 'function') return route(path, init);
    return route || fallback;
  };
}

function getElement<T extends Element = Element>(document: Document, selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Expected ${selector} to exist`);
  return element;
}

function getText(document: Document, selector: string): string {
  return getElement(document, selector).textContent || '';
}

function expectText(document: Document, selector: string, expected: string): void {
  expect(getText(document, selector)).toBe(expected);
}

function expectTextContains(document: Document, selector: string, expected: string): void {
  expect(getText(document, selector)).toContain(expected);
}

function expectTextNotContains(document: Document, selector: string, expected: string): void {
  expect(getText(document, selector)).not.toContain(expected);
}

function expectAttribute(document: Document, selector: string, name: string, expected: string): void {
  expect(getElement(document, selector).getAttribute(name)).toBe(expected);
}

function expectHidden(document: Document, selector: string, expected: boolean): void {
  expect(getElement(document, selector).hasAttribute('hidden')).toBe(expected);
}

function expectDialogOpen(document: Document, selector: string, expected: boolean): void {
  expect(getElement<HTMLDialogElement>(document, selector).open).toBe(expected);
}

function clickSelector(document: Document, selector: string): void {
  click(getElement(document, selector));
}

function inputSelector(document: Document, selector: string, value: string): void {
  input(getElement<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(document, selector), value);
}

function setRunId(document: Document, runId: string): void {
  getElement<HTMLInputElement>(document, '#run-id').value = runId;
}

function openFullResults(document: Document, runId: string): void {
  setRunId(document, runId);
  clickSelector(document, '#full-results-btn');
}

function healthCheckButton(document: Document, label: string): Element {
  const button = [...document.querySelectorAll('.health-check-button')]
    .find((candidate) => (candidate.textContent || '').includes(label));
  if (!button) throw new Error(`Expected health check button ${label} to exist`);
  return button;
}

async function refreshAndSelectFirstRun(document: Document): Promise<void> {
  clickSelector(document, '#refresh-runs');
  await waitFor(document, () => expect(document.querySelectorAll('#runs-list button')).not.toHaveLength(0));
  clickSelector(document, '#runs-list button');
}

describe('kaseki API web console routes', () => {
  test('serves an empty public favicon response', async () => {
    const { response } = await fetchConsole('/favicon.ico');
    expect(response.status).toBe(204);
  });

  test.each(['/', '/ui'])('serves the task console app shell from %s', async (path) => {
    const { response, body } = await fetchConsole(path);
    const dom = new JSDOM(body, { virtualConsole: new VirtualConsole() });
    const document = dom.window.document;

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('content-security-policy')).toContain("style-src 'unsafe-inline'");
    expectText(document, 'h1', 'Kaseki Task Console');
    expectAttribute(document, '#header-api-token', 'aria-label', 'API bearer token');
    expectText(document, 'label[for="repo-url"]', 'Task repository URL');
    expect([...document.querySelectorAll('.tab-button')].map((tab) => tab.textContent?.trim())).toEqual(['Health', 'Submit Task']);
    expect(document.querySelector('#issues-tab')).toBeNull();
    expect(document.querySelector('#issues-repo-url')).toBeNull();
    expect(document.querySelector('#issue-prompt-preview')).toBeNull();
    getElement(document, '[data-testid="task-repo-url"]');
    getElement(document, '[data-probe="/api/v1/preflight"]');
    expectAttribute(document, '[data-probe="/api/v1/gateway-test?stage=1"]', 'data-auth', 'true');
    expectTextContains(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]', 'AI Model Test');
    expectAttribute(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]', 'data-cost-warning', 'true');
    expectAttribute(document, '#task-mode', 'name', 'taskMode');
    expectText(document, '.advanced-options summary', 'Advanced run controls');
    expectAttribute(document, '#task-ref', 'name', 'ref');
    expectAttribute(document, '#publish-mode', 'name', 'publishMode');
    expectAttribute(document, '#timeout-seconds', 'name', 'timeoutSeconds');
    expectAttribute(document, '#changed-files-allowlist', 'name', 'changedFilesAllowlist');
    expectAttribute(document, '#validation-commands', 'name', 'validationCommands');
    expectTextContains(document, '[data-probe="/ready"]', 'Readiness');
    expectTextContains(document, '[data-probe="/api/v1/preflight"]', 'Live preflight');
    getElement(document, '#runs-list');
    expectTextContains(document, '#refresh-runs', 'Refresh runs');
    expectTextContains(document, '#cancel-run', 'Cancel run');
    expectText(document, 'label[for="run-id"]', 'Selected run ID');
    expect(getElement<HTMLInputElement>(document, '#run-id').readOnly).toBe(true);
    expectTextContains(document, '[data-tab="artifacts"]', 'Artifacts');
    expectTextContains(document, '#recommended-artifacts', 'Key Diagnostics');
    expectTextContains(document, '#copy-diagnostic-bundle-btn', 'Copy Debug Summary');
    expectText(document, '#raw-response summary', 'Raw controller response');
    expectHidden(document, '#response-summary', true);
    expect(document.querySelectorAll('.response-panel [aria-live]')).toHaveLength(1);
    expectAttribute(document, '#output-meta', 'role', 'status');
    expectAttribute(document, '#output-meta', 'aria-live', 'polite');
    expectAttribute(document, '#output-meta', 'aria-atomic', 'true');
    expect(getElement(document, '#response-summary').hasAttribute('aria-live')).toBe(false);
    expect(getElement(document, '#output').hasAttribute('aria-live')).toBe(false);
    expect(getElement(document, '#full-results-modal').tagName).toBe('DIALOG');
    expect(getElement(document, '#full-results-modal').hasAttribute('role')).toBe(false);
    expect(getElement(document, '#full-results-modal').hasAttribute('aria-modal')).toBe(false);
    expect(body).toContain("['failed', 'cancelled', 'canceled', 'timed_out']");
    expect(body).toContain("loadModalTab('events', { background: true })");
    expectAttribute(document, '#submit-tab', 'aria-hidden', 'true');
    expect(document.body.textContent).not.toContain('Task Progress');
  });

  test('uses defined design tokens and canonical shared control variants', async () => {
    const { body } = await fetchConsole('/');
    const dom = new JSDOM(body);
    const document = dom.window.document;
    const styles = getElement(document, 'style').textContent || '';
    const declaredTokens = new Set([...styles.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
    const referencedTokens = new Set([...styles.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]));
    const undefinedTokens = [...referencedTokens].filter((token) => !declaredTokens.has(token));

    expect(undefinedTokens).toEqual([]);
    expect(getElement(document, '#submit').classList.contains('button-primary')).toBe(true);
    expect(getElement(document, '#validate').classList.contains('button-secondary')).toBe(true);
    expect(getElement(document, '#cancel-run').classList.contains('button-danger')).toBe(true);
    expect(getElement(document, '#cancel-run').classList.contains('button')).toBe(true);
    expect(getElement(document, '#header-api-token').classList.contains('form-control')).toBe(true);
    expect(getElement(document, '#repo-url').classList.contains('form-control')).toBe(true);
    expect(getElement(document, '#task-state').getAttribute('role')).toBe('status');
  });

  test('opts result-related motion into the no-preference media query', async () => {
    const { body } = await fetchConsole('/');
    const document = new JSDOM(body).window.document;
    const styles = getElement(document, 'style').textContent || '';

    expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)/);
    expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*?\.status-indicator\.running::before\s*\{\s*animation:/);
    expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*?\.health-check-status\.spinner::after\s*\{\s*animation:/);
    expect(styles).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*?\.toast\s*\{\s*animation:/);
  });
});

describe('kaseki API web console behavior', () => {
  test('restores, updates, validates, and persists API bearer tokens', async () => {
    const { dom, document, calls } = await renderConsole({
      storedToken: 'storedtoken123',
      fetchHandler: () => createJsonResponse({ status: 'ok' }),
    });
    const tokenInput = document.querySelector<HTMLInputElement>('#header-api-token');
    expect(tokenInput?.value).toBe('storedtoken123');

    change(tokenInput!, 'newtoken456');
    expect(dom.window.sessionStorage.getItem('kasekiApiToken')).toBe('newtoken456');

    click(document.querySelector('[data-probe="/api/v1/preflight"]'));
    await waitFor(document, () => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ path: '/api/v1/preflight' });
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'Bearer newtoken456' });
    expect(dom.window.sessionStorage.getItem('kasekiApiToken')).toBe('newtoken456');
    await waitFor(document, () => expect(document.querySelector('#state')?.textContent).toBe('Current preflight completed.'));
    calls.length = 0;

    change(tokenInput!, 'bad token with spaces');
    click(document.querySelector('[data-probe="/api/v1/preflight"]'));
    await waitFor(document, () => expect(document.querySelector('#state')?.textContent).toBe('API bearer token format is invalid.'));
    expect(document.querySelector('#output')?.textContent).toContain('Token format looks invalid');
    expect(calls).toHaveLength(0);
  });

  test('keeps phase diagnostics visible while polling a run', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-219/status') {
          return createJsonResponse({
            id: 'kaseki-219',
            status: 'failed',
            correlationId: 'correlation-219',
            diagnosticEntryPoint: 'scouting-validation-errors.jsonl',
            error: 'critical change verification failed',
            phaseOutcome: { scouting: 'completed', weaving: 'failed' },
            diagnosticSummary: {
              phaseDiagnostics: [{ phase: 'scouting', severity: 'critical', reason: 'missing_file' }],
            },
          });
        }
        if (path === '/api/v1/runs') return createJsonResponse({ runs: [{ id: 'kaseki-219', status: 'failed' }] });
        return createJsonResponse({ status: 'ok' });
      },
    });

    click(document.querySelector('#refresh-runs'));
    await waitFor(document, () => expect(document.querySelectorAll('#runs-list button')).toHaveLength(1));
    click(document.querySelector('#runs-list button'));
    await waitFor(document, () => expect(document.querySelector('#response-summary')?.textContent).toContain('Phase diagnostics'));
    expect(document.querySelector('#response-summary')?.textContent).toContain('scouting: critical: missing_file');
    // Note: Correlation ID is no longer displayed (removed for simplicity)
  });

  test('labels a recovered scouting handoff as fallback in phase outcomes', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-220/status': createJsonResponse({
          id: 'kaseki-220', status: 'running',
          phaseOutcome: { scouting: 'completed', weaving: 'running', scoutingFallback: true },
        }),
        '/api/v1/runs': createJsonResponse({ runs: [{ id: 'kaseki-220', status: 'running' }] }),
      }, createJsonResponse({ status: 'ok' })),
    });

    await refreshAndSelectFirstRun(document);
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Scouting: Complete (fallback)'));
    expectTextContains(document, '#response-summary', 'Weaving: In progress');
  });

  test('reuses the retry idempotency key after an uncertain response', async () => {
    let retryAttempts = 0;
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path, init) => {
        if (path === '/api/v1/runs') return createJsonResponse({ runs: [{ id: 'kaseki-261', status: 'completed' }] });
        if (path === '/api/v1/runs/kaseki-261/status') return createJsonResponse({
          id: 'kaseki-261', status: 'completed',
          goalCheck: { status: 'warning', warning: 'goal_check_artifact_missing', exitCode: 0 },
          runEvaluation: { status: 'warning', warning: 'run_evaluation_failed_exit_86', exitCode: 86 },
        });
        if (path === '/api/v1/runs/kaseki-261/retry' && init?.method === 'POST') {
          retryAttempts += 1;
          return retryAttempts === 1
            ? createJsonResponse({ title: 'Soyuz Retry Uncertain', status: 503, detail: 'Retry with the same idempotencyKey.' }, 503)
            : createJsonResponse({ id: 'kaseki-262', status: 'queued' }, 202);
        }
        return createJsonResponse({ status: 'ok' });
      },
    });

    await refreshAndSelectFirstRun(document);
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Completed — review incomplete'));
    expectTextContains(document, '#response-summary', 'goal_check_artifact_missing');
    expectTextContains(document, '#response-summary', 'run_evaluation_failed_exit_86');
    expect(getElement<HTMLButtonElement>(document, '#retry-run-btn').disabled).toBe(false);

    clickSelector(document, '#retry-run-btn');
    await waitFor(document, () => expect(retryAttempts).toBe(1));
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#retry-run-btn').disabled).toBe(false));
    clickSelector(document, '#retry-run-btn');
    await waitFor(document, () => expect(getElement<HTMLInputElement>(document, '#run-id').value).toBe('kaseki-262'));

    const retryCalls = calls.filter((call) => call.path === '/api/v1/runs/kaseki-261/retry' && call.init?.method === 'POST');
    expect(retryAttempts).toBe(2);
    expect(retryCalls).toHaveLength(2);
    const firstKey = JSON.parse(String(retryCalls[0].init?.body || '{}')).idempotencyKey;
    const secondKey = JSON.parse(String(retryCalls[1].init?.body || '{}')).idempotencyKey;
    expect(firstKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(secondKey).toBe(firstKey);
    expect((retryCalls[0].init?.headers as Record<string, string>)['Idempotency-Key']).toBe(firstKey);
  });

  test('prefers durable structured progress events over an inferred Docker-tail status', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs': createJsonResponse({ runs: [{ id: 'kaseki-263', status: 'running' }] }),
        '/api/v1/runs/kaseki-263/status': createJsonResponse({
          id: 'kaseki-263', status: 'running',
          progress: { stage: 'npm run lint:fix', updatedAt: '2026-08-19T21:47:28Z', source: 'docker-logs', timestampEstimated: true },
        }),
        '/api/v1/runs/kaseki-263/events?tail=50': createJsonResponse({
          events: [{ stage: 'validation', displayName: 'Validation', updatedAt: '2026-08-19T21:47:30Z', source: 'progress.jsonl' }],
        }),
      }, createJsonResponse({ status: 'ok' })),
    });

    await refreshAndSelectFirstRun(document);
    await waitFor(document, () => expect(calls.some((call) => call.path === '/api/v1/runs/kaseki-263/events?tail=50')).toBe(true));
    expectTextContains(document, '#response-summary', 'Validation');
    expectTextContains(document, '#response-summary', 'Confirmed controller progress event');
  });

  test('distinguishes a live agent heartbeat from stale substantive progress', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs': createJsonResponse({ runs: [{ id: 'kaseki-live-stale', status: 'running' }] }),
        '/api/v1/runs/kaseki-live-stale/status': createJsonResponse({
          id: 'kaseki-live-stale', status: 'running',
          progress: { stage: 'pi coding agent', updatedAt: '2026-08-19T21:40:00Z' },
          progressHeartbeat: { ageSeconds: 420, stale: true, livenessAgeSeconds: 20 },
        }),
      }, createJsonResponse({ status: 'ok' })),
    });

    await refreshAndSelectFirstRun(document);
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Agent heartbeat 20s ago'));
    expectTextContains(document, '#response-summary', 'no substantive stage or command update for 7m 00s');
    expectTextNotContains(document, '#response-summary', 'worker may still be alive');
  });

  test('loads the recent run list into selectable run buttons', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs': createJsonResponse({
          runs: [
            { id: 'kaseki-101', status: 'running', createdAt: '2026-06-09T12:00:00Z' },
            { id: 'kaseki-102', status: 'completed', createdAt: '2026-06-09T12:05:00Z' },
          ],
        }),
      }),
    });

    click(document.querySelector('#refresh-runs'));
    await waitFor(document, () => expect(document.querySelectorAll('#runs-list button')).toHaveLength(2));

    expect(calls[0]).toMatchObject({ path: '/api/v1/runs' });
    expect([...document.querySelectorAll('#runs-list button')].map((button) => button.textContent)).toEqual([
      expect.stringContaining('kaseki-101'),
      expect.stringContaining('kaseki-102'),
    ]);
    expectTextContains(document, '#runs-list', 'running');
    expectTextContains(document, '#runs-list', 'completed');

    clickSelector(document, '#runs-list button');
    expect(getElement<HTMLInputElement>(document, '#run-id').value).toBe('kaseki-101');
    expect(getElement<HTMLButtonElement>(document, '#cancel-run').disabled).toBe(false);
    expectHidden(document, '#run-links', false);
  });

  test('disables cancellation and surfaces diagnosis for a terminal run', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs': createJsonResponse({ runs: [{ id: 'kaseki-199', status: 'failed', createdAt: '2026-07-04T12:00:00Z' }] }),
        '/api/v1/runs/kaseki-199/status': createJsonResponse({
          id: 'kaseki-199',
          status: 'failed',
          lifecyclePhase: 'terminal',
          cancellable: false,
          attempt: { current: 2, maximum: 2, state: 'exhausted' },
          diagnosis: { severity: 'error', summary: 'Provider retry exhausted', remediation: 'Inspect provider attempts' },
        }),
        '/api/v1/runs/kaseki-199/artifacts': createJsonResponse({ artifacts: [] }),
      }),
    });

    await refreshAndSelectFirstRun(document);
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Provider retry exhausted'));
    expect(getElement<HTMLButtonElement>(document, '#cancel-run').disabled).toBe(true);
    // Note: "Provider attempt" field is no longer displayed (removed for simplicity)
    expectTextContains(document, '#response-summary', 'Inspect provider attempts');
  });

  test('displays gateway and inference test buttons with correct endpoints', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: () => createJsonResponse({ status: 'ok' }),
    });

    expect(healthCheckButton(document, 'API Connection').getAttribute('data-probe')).toBe('/api/v1/gateway-test?stage=1');
    expect(healthCheckButton(document, 'AI Model Test').getAttribute('data-probe'))
      .toBe('/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true');

    const checkStatusButton = [...document.querySelectorAll('.health-check-button')]
      .find(btn => (btn.textContent || '').includes('Check Status'));
    expect(checkStatusButton).toBeUndefined();
  });

  test('reports gateway, Pi adapter, and evaluation outcomes independently', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': createJsonResponse({
          status: 'partial',
          partialSuccess: true,
          responseSmokeValidated: false,
          gatewayInferenceValidated: false,
          piAdapterValidated: true,
          evaluationValidated: true,
          responseTime: 19753,
          piProviderSmoke: { status: 'ok', detail: 'Pi gateway provider produced assistant text', responseTime: 1200 },
          evaluationSmoke: { status: 'ok', detail: 'Typed evaluation passed', responseTime: 500 },
          modelTest: { gatewayInferenceMs: 19753, piAdapterMs: 1200, evaluationMs: 500 },
        }),
      }, createJsonResponse({ status: 'ok' })),
    });

    click(healthCheckButton(document, 'AI Model Test'));
    await waitFor(document, () => expectTextContains(document, '[data-summary="llm-test"]', 'Gateway inference failed'));
    expectTextContains(document, '[data-summary="llm-test"]', 'Pi adapter passed');
    expectTextContains(document, '[data-summary="llm-test"]', 'Evaluation passed');
    expectTextContains(document, '#response-summary', 'Gateway inference failed');
    expectTextContains(document, '#response-summary', 'Pi adapter passed');
    expectTextContains(document, '#response-summary', 'Evaluation passed');
  });

  test('serializes diagnostics and reports the queued state', async () => {
    let rejectGateway: ((error: Error) => void) | undefined;
    let rejectInference: ((error: Error) => void) | undefined;
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?stage=1': () => {
          return new Promise((_resolve, reject) => { rejectGateway = reject; });
        },
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': () => {
          return new Promise((_resolve, reject) => { rejectInference = reject; });
        },
        '/api/v1/runs': createJsonResponse({ runs: [] }),
      }, createJsonResponse({ status: 'ok' })),
    });
    const gateway = getElement<HTMLButtonElement>(document, '[data-probe="/api/v1/gateway-test?stage=1"]');
    const inference = getElement<HTMLButtonElement>(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]');
    const repo = getElement<HTMLInputElement>(document, '[name="repoUrl"]');
    click(gateway);
    await waitFor(document, () => expect(gateway.disabled).toBe(true));
    expect(inference.disabled).toBe(false);
    click(inference);
    await waitFor(document, () => expect(inference.disabled).toBe(true));
    expect(repo.disabled).toBe(false);
    expectTextContains(document, '#diagnostic-queue-state', 'Diagnostic queued: AI Model Test');
    rejectGateway?.(new Error('gateway unavailable'));
    await waitFor(document, () => expect(gateway.disabled).toBe(false));
    expect(inference.disabled).toBe(true);
    await waitFor(document, () => expectTextContains(document, '#diagnostic-queue-state', 'Diagnostic running: AI Model Test'));
    rejectInference?.(new Error('inference unavailable'));
    await waitFor(document, () => expect(inference.disabled).toBe(false));
    expect(repo.disabled).toBe(false);
    expectText(document, '#diagnostic-queue-state', 'Diagnostics are ready.');
  });

  test('shows a published pull request prominently for a terminal run', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-304/status': createJsonResponse({
          id: 'kaseki-304',
          status: 'completed',
          prUrl: 'https://github.com/CyanAutomation/tako-bako/pull/29',
        }),
        '/api/v1/runs/kaseki-304/artifacts': createJsonResponse({ artifacts: [] }),
      }),
    });

    setRunId(document, 'kaseki-304');
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expect(getElement<HTMLElement>(document, '#pull-request-link').hidden).toBe(false));
    expectAttribute(document, '#pull-request-link', 'href', 'https://github.com/CyanAutomation/tako-bako/pull/29');
  });

  test('keeps the pull-request link hidden until the API returns an absolute HTTP URL', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-304/status': createJsonResponse({
          id: 'kaseki-304', status: 'running', prUrl: '#',
          progress: {
            stage: 'pi coding agent2026-09-16T08:19:21.399658807Z',
            updatedAt: '2026-09-16T08:19:21.399658807Z',
          },
        }),
        '/api/v1/runs/kaseki-304/artifacts': createJsonResponse({ artifacts: [] }),
      }),
    });

    setRunId(document, 'kaseki-304');
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expect(calls.some((call) => call.path === '/api/v1/runs/kaseki-304/status')).toBe(true));
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'pi coding agent'));
    expectHidden(document, '#pull-request-link', true);
    expect(getElement(document, '#pull-request-link').hasAttribute('href')).toBe(false);
    expectTextNotContains(document, '#response-summary', '2026-09-16T08:19:21');
  });

  test('summarizes gateway smoke results without OpenRouter recovery status', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/gateway-test?stage=1') {
          return createJsonResponse({ status: 'error', responseTime: 125 });
        }
        if (path === '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true') {
          return createJsonResponse({
            status: 'ok',
            responseTime: 480,
            outputTokens: 7,
            streamSmokeValidated: true,
            largePromptSmokeValidated: true,
            piProviderSmoke: { status: 'ok' },
          });
        }
        if (path === '/api/v1/runs') return createJsonResponse({ runs: [] });
        return createJsonResponse({ status: 'ok' });
      },
    });

    click(document.querySelector('[data-probe="/api/v1/gateway-test?stage=1"]'));
    await waitFor(document, () => expect(document.querySelector('[data-summary="gateway"]')?.textContent).toBe('Failed'));
    expect(document.querySelector('[data-summary="gateway"]')?.className).toContain('bad');

    click(document.querySelector('[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]'));
    await waitFor(document, () => expect(document.querySelector('#response-summary')?.textContent).toContain('Gateway inference passed. Pi adapter passed.'));
    expectText(document, '[data-summary="llm-test"]', 'Gateway inference passed · Pi adapter passed · gateway 480ms · 7 tokens stream ok, large ok');
    expect(document.querySelector('#response-summary')?.textContent).not.toContain('OpenRouter');
  });

  test('summarizes labeled gateway, Pi adapter, and end-to-end telemetry', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': createJsonResponse({
          status: 'ok',
          responseTime: 600,
          outputTokens: 11,
          modelTest: {
            gatewayInferenceMs: 420,
            piAdapterMs: 35,
            endToEndMs: 475,
          },
          streamSmokeValidated: true,
          largePromptSmokeValidated: true,
          piProviderSmoke: { status: 'ok' },
        }),
        '/api/v1/runs': createJsonResponse({ runs: [] }),
      }, createJsonResponse({ status: 'ok' })),
    });

    clickSelector(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]');

    await waitFor(document, () => expectText(
      document,
      '[data-summary="llm-test"]',
      'Gateway inference passed · Pi adapter passed · gateway 420ms · Pi 35ms · total 475ms · 11 tokens stream ok, large ok',
    ));
  });

  test('makes missing token usage explicit after a successful model test', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': createJsonResponse({
          status: 'ok',
          responseTime: 480,
          streamSmokeValidated: true,
          largePromptSmokeValidated: true,
          piProviderSmoke: { status: 'ok' },
        }),
      }, createJsonResponse({ status: 'ok', runs: [] })),
    });

    clickSelector(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]');

    await waitFor(document, () => expectTextContains(document, '[data-summary="llm-test"]', 'token usage not reported'));
    expectTextContains(document, '[data-summary="llm-test"]', 'Gateway inference passed');
    expectTextContains(document, '#response-summary', 'Pi adapter passed.');
  });

  test('uses token counts reported in the provider usage object', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': createJsonResponse({
          status: 'ok',
          responseTime: 480,
          usage: { total_tokens: 19 },
          piProviderSmoke: { status: 'ok' },
        }),
      }, createJsonResponse({ status: 'ok', runs: [] })),
    });

    clickSelector(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]');

    await waitFor(document, () => expectTextContains(document, '[data-summary="llm-test"]', '19 tokens'));
    expectTextNotContains(document, '[data-summary="llm-test"]', 'token usage not reported');
  });

  test('keeps Pi provider gateway smoke diagnostics for adapter failures', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true': createJsonResponse({
          status: 'ok',
          responseTime: 510,
          partialSuccess: true,
          piProviderSmoke: {
            status: 'error',
            remediation: 'Check gateway configuration and Pi provider registration',
            diagnostics: {
              fieldsFound: ['message.output_text'],
              suggestedPatterns: ['message.output_text'],
              eventsByType: { message: 2 },
              debugOutputPath: '/tmp/pi-provider-debug.jsonl',
            },
          },
        }),
        '/api/v1/runs': createJsonResponse({ runs: [] }),
      }, createJsonResponse({ status: 'ok' })),
    });

    clickSelector(document, '[data-probe="/api/v1/gateway-test?inference=true&stage=2&responseSmoke=true&piProvider=true&evaluation=true"]');

    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Gateway inference passed. Pi adapter failed.'));
    expectTextContains(document, '#response-summary', 'Fields found: message.output_text');
    expectTextContains(document, '#response-summary', 'Event types seen: message(2)');
    expectTextContains(document, '#response-summary', 'Remediation: Check gateway configuration and Pi provider registration');
    expectTextContains(document, '[data-summary="llm-test"]', 'Gateway inference passed · Pi adapter failed');
    expect(getElement(document, '[data-summary="llm-test"]').className).toContain('warning');
  });

  test('shows failure reasons and progress context in recent runs', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: async (path) => {
        if (path !== '/api/v1/runs') return createJsonResponse({});
        const retryTimeoutMs = Number(process.env.TEST_RETRY_TIMEOUT ?? 10);
        await new Promise((resolve) => setTimeout(resolve, retryTimeoutMs));
        return createJsonResponse({
          runs: [
            {
              id: 'kaseki-901',
              status: 'failed',
              createdAt: '2026-06-09T12:00:00Z',
              failureClass: 'validation_failed',
              error: 'fallback error',
              taskProgressPercent: 25,
              progress: { stage: 'pre-agent validation' },
            },
          ],
        });
      },
    });

    click(document.querySelector('#refresh-runs'));
    await waitFor(document, () => expect(document.querySelectorAll('#runs-list button')).toHaveLength(1));
    expect(document.querySelector('#runs-list')?.textContent).toContain('validation_failed');
    expect(document.querySelector('#runs-list')?.textContent).toContain('pre-agent validation');
    expect(document.querySelector('#runs-list')?.textContent).toContain('25%');
    expect(document.querySelector('#runs-list button')?.getAttribute('title')).toContain('validation_failed');
  });

  test('prefers a specific terminal failure reason over a stale persisted failure class', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs': createJsonResponse({ runs: [{
          id: 'kaseki-905', status: 'failed', createdAt: '2026-06-09T12:00:00Z',
          failureClass: 'metadata_write_invalid',
          error: 'critical_change_expectations_failed: required file missing from changed-files.txt: docs/DEPLOYMENT_TROUBLESHOOTING.md',
        }] }),
      }),
    });

    clickSelector(document, '#refresh-runs');
    await waitFor(document, () => expect(document.querySelectorAll('#runs-list button')).toHaveLength(1));

    const runButton = getElement(document, '#runs-list button');
    expect(runButton.textContent).toContain('critical_change_expectations');
    expect(runButton.textContent).not.toContain('metadata_write_invalid');
  });

  test('describes empty assistant turns in the evaluator phase without claiming the coding run has no diff', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-906/status': createJsonResponse({
          id: 'kaseki-906', status: 'failed',
          error: 'provider_empty_assistant_turn: Provider returned output tokens but no assistant text (phase: run-evaluation)',
          failureJsonContent: { provider_error_type: 'provider_empty_assistant_turn', provider_error_phase: 'run-evaluation' },
        }),
        '/api/v1/runs': createJsonResponse({ runs: [] }),
      }),
    });

    setRunId(document, 'kaseki-906');
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Provider returned empty evaluator response'));
    expectTextContains(document, '#response-summary', 'final evaluator produced no assistant text or tool calls');
    expectTextNotContains(document, '#response-summary', 'no repository diff');
  });

  test('marks terminal evaluator warnings as review incomplete rather than an ordinary completion', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-907/status': createJsonResponse({
          id: 'kaseki-907', status: 'completed',
          runEvaluation: { status: 'warning', exitCode: 86, warning: 'run_evaluation_failed_exit_86' },
        }),
        '/api/v1/runs': createJsonResponse({ runs: [] }),
      }),
    });

    setRunId(document, 'kaseki-907');
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Completed — review incomplete'));
  });

  test('loads artifact lists in the full-results modal with DOM controls for text artifacts only', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-301/status': createJsonResponse({ id: 'kaseki-301', status: 'running' }),
        '/api/v1/runs/kaseki-301/artifacts': createJsonResponse({
          artifacts: [
            { name: 'report.json', available: true, contentType: 'application/json', size: '1 KB' },
            { name: 'archive.tar', available: true, contentType: 'application/x-tar', size: '8 KB' },
            { name: 'missing.txt', available: false, contentType: 'text/plain', size: '1 KB' },
          ],
        }),
        '/api/v1/results/kaseki-301/report.json': createJsonResponse({
          response: {
            file: 'report.json',
            contentType: 'application/json',
            content: '{"status":"ok"}',
          },
        }),
      }),
    });

    openFullResults(document, 'kaseki-301');
    await waitFor(document, () => expect(calls.map((call) => call.path)).toContain('/api/v1/runs/kaseki-301/status'));

    clickSelector(document, '.tab-btn[data-tab="artifacts"]');
    await waitFor(document, () => expect(document.querySelectorAll('#artifacts-output .artifact-item')).toHaveLength(1));

    expectDialogOpen(document, '#full-results-modal', true);
    expectText(document, '#modal-title-heading', 'Full Results — kaseki-301');
    expectAttribute(document, '.modal-body [role="tablist"]', 'aria-label', 'Run results');
    expectAttribute(document, '#modal-tab-artifacts', 'role', 'tab');
    expectAttribute(document, '#modal-tab-artifacts', 'aria-controls', 'tab-artifacts');
    expectAttribute(document, '#tab-artifacts', 'role', 'tabpanel');
    expectAttribute(document, '#tab-artifacts', 'aria-labelledby', 'modal-tab-artifacts');
    expectHidden(document, '#tab-artifacts', false);
    expectAttribute(document, '#tab-artifacts', 'aria-hidden', 'false');
    expectHidden(document, '#tab-status', true);
    expectAttribute(document, '#tab-status', 'aria-hidden', 'true');
    expectText(document, '#artifacts-output .artifact-item-name', 'report.json');
    expectTextNotContains(document, '#artifacts-output', 'archive.tar');
    expectTextNotContains(document, '#artifacts-output', 'missing.txt');

    clickSelector(document, '#artifacts-output .artifact-item');
    await waitFor(document, () => expectTextContains(document, '.artifact-content-pre', '"status": "ok"'));
    expectTextNotContains(document, '.artifact-content-pre', 'report.json');

    clickSelector(document, '#modal-close-btn');
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expectHidden(document, '#tab-status', false));
    expectAttribute(document, '#tab-status', 'aria-hidden', 'false');
    expectHidden(document, '#tab-artifacts', true);
    expectAttribute(document, '#tab-artifacts', 'aria-hidden', 'true');
  });

  test('reads JSONL artifacts as text and builds the token timeline from JSONL lines', async () => {
    const ledger = [
      JSON.stringify({ phase: 'goal-setting', billed_input_tokens: 20, output_tokens: 5 }),
      JSON.stringify({ phase: 'coding', billed_input_tokens: 30, output_tokens: 7 }),
    ].join('\n') + '\n';
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-322/status') return createJsonResponse({ id: 'kaseki-322', status: 'completed' });
        if (path === '/api/v1/runs/kaseki-322/artifacts') return createJsonResponse({
          artifacts: [{ name: 'token-ledger.jsonl', available: true, contentType: 'text/plain', size: ledger.length }],
        });
        if (path === '/api/v1/results/kaseki-322/token-ledger.jsonl') {
          return createTextResponse(ledger, 200, 'application/x-jsonl');
        }
        return createJsonResponse({});
      },
    });

    openFullResults(document, 'kaseki-322');
    await waitFor(document, () => expectText(document, '#token-timeline-output', '2 stages · 50 input tokens · 12 output tokens'));

    clickSelector(document, '.tab-btn[data-tab="artifacts"]');
    await waitFor(document, () => expect(document.querySelectorAll('#artifacts-output .artifact-item')).toHaveLength(1));
    clickSelector(document, '#artifacts-output .artifact-item');
    await waitFor(document, () => expectTextContains(document, '.artifact-content-pre', '"phase":"goal-setting"'));
    expectTextContains(document, '.artifact-content-pre', '"phase":"coding"');
    expectTextNotContains(document, '#artifacts-output', 'Could not reach the controller');
  });

  test('opens the native results dialog with initial focus and standard dismissal', async () => {
    const { dom, document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-301/status': createJsonResponse({ id: 'kaseki-301', status: 'running' }),
      }),
    });

    const fullResultsButton = getElement<HTMLButtonElement>(document, '#full-results-btn');
    getElement(document, '#run-links').removeAttribute('hidden');
    fullResultsButton.focus();
    expect(document.activeElement).toBe(fullResultsButton);
    openFullResults(document, 'kaseki-301');
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));
    const dialog = getElement<HTMLDialogElement>(document, '#full-results-modal');
    expectAttribute(document, '#full-results-modal', 'aria-labelledby', 'modal-title-heading');
    expect(dialog.hasAttribute('closedby')).toBe(true);
    expect(document.querySelector('header')?.hasAttribute('inert')).toBe(false);
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false);

    const closeButton = getElement<HTMLButtonElement>(document, '#modal-close-btn');
    const statusTab = getElement<HTMLButtonElement>(document, '#modal-tab-status');
    expect(document.activeElement).toBe(closeButton);

    const nextTab = new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    statusTab.dispatchEvent(nextTab);
    expect(nextTab.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('modal-tab-events');
    expectAttribute(document, '#modal-tab-events', 'aria-selected', 'true');
    expectAttribute(document, '#modal-tab-events', 'tabindex', '0');
    expectAttribute(document, '#modal-tab-status', 'tabindex', '-1');

    click(closeButton);
    expectDialogOpen(document, '#full-results-modal', false);
    expect(document.activeElement).toBe(fullResultsButton);

    fullResultsButton.focus();
    openFullResults(document, 'kaseki-301');
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));
    const cancelEvent = new dom.window.Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(false);
    // JSDOM does not perform the user agent's default close after a cancel event.
    if (!cancelEvent.defaultPrevented) dialog.close();
    expectDialogOpen(document, '#full-results-modal', false);
    expect(document.activeElement).toBe(fullResultsButton);
  });

  test('keeps light-dismiss fallback when closedBy exists without requestClose support', async () => {
    const { dom, document } = await renderConsole({ closedByPropertyStub: true });
    const dialog = getElement<HTMLDialogElement>(document, '#full-results-modal');

    expect('closedBy' in dialog).toBe(true);
    expect(typeof (dialog as HTMLDialogElement & { requestClose?: unknown }).requestClose).toBe('undefined');
    openFullResults(document, 'kaseki-301');
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));

    dialog.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
    dialog.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));

    expectDialogOpen(document, '#full-results-modal', false);
  });

  test('supports arrow key navigation across the remaining console tabs', async () => {
    const { dom, document } = await renderConsole();
    const healthTab = getElement<HTMLButtonElement>(document, '.tab-button[data-tab="health"]');
    healthTab.focus();

    const nextTab = new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    healthTab.dispatchEvent(nextTab);

    const submitTab = getElement<HTMLButtonElement>(document, '.tab-button[data-tab="submit"]');
    expect(nextTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(submitTab);
    expectAttribute(document, '.tab-button[data-tab="submit"]', 'tabindex', '0');
    expectAttribute(document, '.tab-button[data-tab="health"]', 'tabindex', '-1');
    expectHidden(document, '#submit-tab', false);
    expectHidden(document, '#health-tab', true);
  });

  test('leads failed status results with an actionable compact summary', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-303/status': createJsonResponse({
          id: 'kaseki-303',
          status: 'failed',
          exitCode: 88,
          attempt: { phase: 'coding', current: 2, maximum: 2, provider: 'gateway' },
          diagnosis: {
            phase: 'coding',
            summary: 'Provider finish_reason: error',
            remediation: 'Inspect provider-attempts.jsonl.',
          },
          artifacts: { diagnosticFiles: ['provider-attempts.jsonl', 'gateway-summary.json'] },
        }),
      }),
    });

    openFullResults(document, 'kaseki-303');
    await waitFor(document, () => expectTextContains(document, '#status-output', 'RUN SUMMARY'));
    const text = getText(document, '#status-output');
    expect(text).toContain('Provider: gateway');
    expect(text).toContain('Attempts: 2/2');
    expect(text).toContain('Diagnostics: provider-attempts.jsonl, gateway-summary.json');
    expect(text).toContain('Open the Artifacts tab for the raw files and the Events tab for the timeline.');
    expect(text).not.toContain('RAW STATUS');
  });

  test('retains recent repository suggestions for Submit Task', async () => {
    const recentRepo = 'https://github.com/CyanAutomation/kaseki-agent';
    const { dom, document } = await renderConsole({ storedRecentRepos: [recentRepo] });

    const repoInput = getElement<HTMLInputElement>(document, '#repo-url');
    repoInput.focus();
    const recentRepoOption = getElement(document, '#recent-repos-dropdown .recent-repo-item');
    expect(recentRepoOption.textContent).toContain(recentRepo);

    click(recentRepoOption);

    expect(repoInput.value).toBe(recentRepo);
    expect(JSON.parse(dom.window.sessionStorage.getItem('kasekiRecentRepos') || '[]')).toEqual([recentRepo]);
  });

  test('submitting a validated task immediately surfaces the new run id', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/validate': createJsonResponse({
          isValid: true,
          checks: [{ name: 'repo-reachable', status: 'pass', message: 'ok' }],
          estimatedDurationSeconds: 10,
        }),
        '/api/v1/runs': createJsonResponse({
          id: 'kaseki-777',
          status: 'queued',
          createdAt: '2026-06-12T21:30:00.000Z',
        }, 202),
        '/api/v1/runs/kaseki-777/status': createJsonResponse({ id: 'kaseki-777', status: 'running', elapsedSeconds: 1 }),
      }, createJsonResponse({ runs: [] })),
    });

    const runIdInput = getElement<HTMLInputElement>(document, '#run-id');

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Inspect the repository and report stage naming drift.');
    runIdInput.value = 'kaseki-old';
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));

    clickSelector(document, '#submit');
    expect(runIdInput.value).toBe('');
    expectText(document, '#output-meta', 'Status: submitting');
    expectTextNotContains(document, '#output-meta', 'kaseki-old');
    await waitFor(document, () => expect(getElement<HTMLInputElement>(document, '#run-id').value).toBe('kaseki-777'));
    expectTextContains(document, '#output-meta', 'Run ID: kaseki-777');
    expectText(document, '#state', 'Run submitted.');
    const submitCall = calls.find((call) => call.path === '/api/v1/runs' && call.init?.method === 'POST');
    expect(submitCall).toBeDefined();
    const submitBody = JSON.parse(String(submitCall?.init?.body || '{}')) as { idempotencyKey?: string };
    expect(submitBody.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  test('can explicitly submit a validated task directly to this Kaseki host', async () => {
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path, init) => {
        if (path === '/api/v1/validate') return createJsonResponse({ isValid: true, checks: [] });
        if (path === '/api/v1/runs/local' && init?.method === 'POST') {
          return createJsonResponse({ id: 'kaseki-direct-1', status: 'queued' }, 202);
        }
        if (path === '/api/v1/runs/kaseki-direct-1/status') {
          return createJsonResponse({ id: 'kaseki-direct-1', status: 'running', elapsedSeconds: 1 });
        }
        return createJsonResponse({ runs: [] });
      },
    });

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Submit this task directly to the local Kaseki controller.');
    expectTextContains(document, '#submission-target-help', 'check Soyuz before resubmitting locally');
    getElement<HTMLInputElement>(document, '#direct-local-submission').checked = true;
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));
    clickSelector(document, '#submit');
    await waitFor(document, () => expect(getElement<HTMLInputElement>(document, '#run-id').value).toBe('kaseki-direct-1'));

    expect(calls.some((call) => call.path === '/api/v1/runs/local' && call.init?.method === 'POST')).toBe(true);
    expect(calls.some((call) => call.path === '/api/v1/runs' && call.init?.method === 'POST')).toBe(false);
    expectText(document, '#state', 'Run submitted directly to this Kaseki host.');
  });

  test('shows trusted Soyuz provenance and the local diagnostic ID in run details', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/validate': createJsonResponse({ isValid: true, checks: [] }),
        '/api/v1/runs': createJsonResponse({
          id: '11111111-1111-4111-8111-111111111111',
          localRunId: 'kaseki-777',
          status: 'queued',
          createdAt: '2026-10-17T21:30:00.000Z',
          origin: { type: 'kaseki', id: 'kaseki-prod' },
          retryOf: '22222222-2222-4222-8222-222222222222',
        }, 202),
      }, createJsonResponse({ runs: [] })),
    });

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Inspect the repository and report stage naming drift.');
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));
    clickSelector(document, '#submit');
    await waitFor(document, () => expect(getText(document, '#response-summary')).toContain('kaseki-prod'));

    expectTextContains(document, '#response-summary', 'Origin');
    expectTextContains(document, '#response-summary', 'Retry of');
    expectTextContains(document, '#response-summary', 'Local diagnostic ID');
    expectTextContains(document, '#response-summary', 'kaseki-777');
  });

  test('reuses a pending idempotency key when the same request is submitted after an uncertain response', async () => {
    let submissionAttempts = 0;
    const { document, calls } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path, init) => {
        if (path === '/api/v1/validate') return createJsonResponse({ isValid: true, checks: [] });
        if (path === '/api/v1/runs' && init?.method === 'POST') {
          submissionAttempts += 1;
          if (submissionAttempts === 1) {
            return createJsonResponse({
              title: 'Soyuz Submission Uncertain',
              status: 503,
              detail: 'Retry with the same Idempotency-Key.',
              retryWithSameIdempotencyKey: true,
            }, 503);
          }
          return createJsonResponse({ id: '11111111-1111-4111-8111-111111111111', status: 'queued' }, 202);
        }
        if (path.endsWith('/status')) return createJsonResponse({ id: '11111111-1111-4111-8111-111111111111', status: 'running' });
        return createJsonResponse({ runs: [] });
      },
    });

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Inspect the repository and report stage naming drift.');
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));

    clickSelector(document, '#submit');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));
    clickSelector(document, '#submit');
    await waitFor(document, () => expect(getElement<HTMLInputElement>(document, '#run-id').value).toBe('11111111-1111-4111-8111-111111111111'));

    const submissionBodies = calls
      .filter((call) => call.path === '/api/v1/runs' && call.init?.method === 'POST')
      .map((call) => JSON.parse(String(call.init?.body || '{}')) as { idempotencyKey?: string });
    expect(submissionAttempts).toBe(2);
    expect(submissionBodies).toHaveLength(2);
    expect(submissionBodies[0].idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(submissionBodies[1].idempotencyKey).toBe(submissionBodies[0].idempotencyKey);
  });

  test('updates the visible status when the first run poll is already terminal', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path, init) => {
        if (path === '/api/v1/validate') return createJsonResponse({ isValid: true, checks: [] });
        if (path === '/api/v1/runs' && init?.method === 'POST') {
          return createJsonResponse({
            id: 'kaseki-981',
            status: 'queued',
            diagnosticSummary: { primaryReason: 'Mock run detail remains available for inspection.' },
            debugPayload: { marker: 'mock-raw-json-inspection-marker' },
          }, 202);
        }
        if (path === '/api/v1/runs/kaseki-981/status') {
          return createJsonResponse({
            id: 'kaseki-981',
            status: 'completed',
            taskProgressPercent: 100,
            diagnosticSummary: { primaryReason: 'Mock run detail remains available for inspection.' },
          });
        }
        if (path === '/api/v1/runs/kaseki-981/artifacts') return createJsonResponse({ artifacts: [], recommended: [] });
        return createJsonResponse({ runs: [] });
      },
    });

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Make a small, validated UI improvement.');
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));
    clickSelector(document, '#submit');

    await waitFor(document, () => expectTextContains(document, '[data-summary="run"]', 'completed'));
    expectText(document, '#output-meta', 'Status: completed | Run ID: kaseki-981');
    expect(document.querySelectorAll('.response-panel [aria-live]')).toHaveLength(1);
    expectTextContains(document, '#response-summary', 'Mock run detail remains available for inspection.');
    expectTextContains(document, '#output', 'mock-raw-json-inspection-marker');
    expect(getElement(document, '#output').hasAttribute('aria-live')).toBe(false);
    expect(getElement(document, '#header-status').classList.contains('completed')).toBe(true);
    expectText(document, '#header-status', 'Run');
    expectText(document, '#task-state', 'Run submitted.');
    expectAttribute(document, '.response-panel', 'data-state', 'populated');
  });

  test('renders stdout modal content from structured log responses', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-302/status') return createJsonResponse({ id: 'kaseki-302', status: 'running' });
        if (path === '/api/v1/runs/kaseki-302/logs/stdout?tail=lines&lines=200') {
          return createJsonResponse({ logType: 'stdout', content: 'line one\nline two\n', size: 18 });
        }
        return createJsonResponse({});
      },
    });

    const runIdInput = document.querySelector<HTMLInputElement>('#run-id');
    if (!runIdInput) throw new Error('Expected #run-id to exist');
    runIdInput.value = 'kaseki-302';
    click(document.querySelector('#full-results-btn'));
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));

    click(document.querySelector('.tab-btn[data-tab="stdout"]'));
    await waitFor(document, () => expect(document.querySelector('#stdout-output')?.textContent).toBe('line one\nline two\n'));
    expect(document.querySelector('#stdout-output')?.textContent).not.toBe('[object Object]');
  });

  test('shows a clear empty state when a completed run has no stdout log', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-323/status') return createJsonResponse({ id: 'kaseki-323', status: 'completed' });
        if (path === '/api/v1/runs/kaseki-323/logs/stdout?tail=lines&lines=200') {
          return createJsonResponse({ title: 'Log file not found', detail: 'stdout was not captured' }, 404);
        }
        if (path === '/api/v1/runs/kaseki-323/artifacts') return createJsonResponse({ artifacts: [] });
        return createJsonResponse({});
      },
    });

    openFullResults(document, 'kaseki-323');
    await waitFor(document, () => expectText(document, '#stdout-output', 'No stdout log was captured for this run.'));
    expectTextNotContains(document, '#stdout-output', 'HTTP 404');

    clickSelector(document, '.tab-btn[data-tab="stdout"]');
    await waitFor(document, () => expectText(document, '#stdout-output', 'No stdout log was captured for this run.'));
    expectTextNotContains(document, '#state', '404');
    expectTextNotContains(document, '#response-summary', 'Log file not found');
  });

  test('still surfaces real stdout access errors in the response panel', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-324/status') return createJsonResponse({ id: 'kaseki-324', status: 'completed' });
        if (path === '/api/v1/runs/kaseki-324/logs/stdout?tail=lines&lines=200') {
          return createJsonResponse({ title: 'Permission required', detail: 'stdout access is restricted' }, 403);
        }
        if (path === '/api/v1/runs/kaseki-324/artifacts') return createJsonResponse({ artifacts: [] });
        return createJsonResponse({});
      },
    });

    openFullResults(document, 'kaseki-324');
    clickSelector(document, '.tab-btn[data-tab="stdout"]');
    await waitFor(document, () => expectTextContains(document, '#response-summary', 'Permission required'));
    expectTextContains(document, '#stdout-output', 'HTTP 403');
  });

  test('renders progress events as a readable timeline rather than raw JSON', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-305/status') return createJsonResponse({ id: 'kaseki-305', status: 'running' });
        if (path === '/api/v1/runs/kaseki-305/events?tail=50') return createJsonResponse({
          events: [{
            stage: 'goal check', status: 'started', message: 'started',
            updatedAt: '2026-09-03T17:20:52.604Z', timestamp: '2000-01-01T00:00:00Z',
          }, {
            stage: 'validation', status: 'finished', message: 'passed', timestamp: '2026-09-03T17:21:38.458Z',
          }, {
            event_type: 'coding_attempt', detail: { attempt: 2, provider: 'gateway' }, updatedAt: '2026-09-03T17:22:00Z',
          }, {
            event_type: 'error', error_type: 'provider_failure', detail: 'gateway unavailable', updatedAt: '2026-09-03T17:22:10Z',
          }],
        });
        return createJsonResponse({});
      },
    });

    const runIdInput = getElement<HTMLInputElement>(document, '#run-id');
    runIdInput.value = 'kaseki-305';
    clickSelector(document, '#full-results-btn');
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));
    clickSelector(document, '.tab-btn[data-tab="events"]');
    await waitFor(document, () => expectTextContains(document, '#events-output', 'Goal Check — started'));
    expectTextContains(document, '#events-output', '2026-09-03 17:20:52Z');
    expectTextNotContains(document, '#events-output', '2000-01-01');
    expectTextContains(document, '#events-output', 'Validation — passed');
    expectTextContains(document, '#events-output', 'Coding Attempt — { "attempt": 2, "provider": "gateway" }');
    expectTextContains(document, '#events-output', 'Error — provider_failure: gateway unavailable');
    expectTextNotContains(document, '#events-output', '"events"');
  });

  test('serializes structured stdout content instead of rendering [object Object]', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-303/status') return createJsonResponse({ id: 'kaseki-303', status: 'completed' });
        if (path === '/api/v1/runs/kaseki-303/logs/stdout?tail=lines&lines=200') {
          return createJsonResponse({ logType: 'stdout', content: { message: 'structured agent output' } });
        }
        return createJsonResponse({});
      },
    });

    const runIdInput = document.querySelector<HTMLInputElement>('#run-id');
    if (!runIdInput) throw new Error('Expected #run-id to exist');
    runIdInput.value = 'kaseki-303';
    click(document.querySelector('#full-results-btn'));
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));

    click(document.querySelector('.tab-btn[data-tab="stdout"]'));
    await waitFor(document, () => expect(document.querySelector('#stdout-output')?.textContent).toContain('structured agent output'));
    expect(document.querySelector('#stdout-output')?.textContent).not.toBe('[object Object]');
  });

  test('does not warn about a successful empty-diff run', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => {
        if (path === '/api/v1/runs/kaseki-304/status') {
          return createJsonResponse({
            id: 'kaseki-304',
            status: 'completed',
            exitCode: 0,
            resultSummaryContent: '# Summary\nChanged Files: 0\nDiff Lines: 0',
          });
        }
        return createJsonResponse({});
      },
    });

    const runIdInput = document.querySelector<HTMLInputElement>('#run-id');
    if (!runIdInput) throw new Error('Expected #run-id to exist');
    runIdInput.value = 'kaseki-304';
    click(document.querySelector('#full-results-btn'));
    await waitFor(document, () => expect(document.querySelector('#status-output')?.textContent).toContain('Status: completed'));
    expect(document.querySelector('#status-output')?.textContent).not.toContain('fallback/failure signals');
  });

  test('summarizes noisy preflight and artifact responses in the response panel', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/preflight': createJsonResponse({
          status: 'ok',
          checks: [
            { name: 'results-dir', ok: true, detail: 'writable' },
            { name: 'template', ok: false, detail: 'stale', remediation: 'bootstrap' },
          ],
          image: 'docker.io/cyanautomation/kaseki-agent:latest',
          templateRef: 'abc123',
          resultsDir: '/agents/kaseki-results',
          containerStartup: {
            scope: 'startup',
            current: false,
            readinessImpact: 'excluded-from-current-readiness',
            timestamp: '2026-06-15T21:47:29.203Z',
            checks: [
              { name: 'git-freshness', ok: true, detail: 'Git repository is readable and at ref: d8cf3954' },
            ],
          },
          doctorStdoutTail: 'large nested payload should not be displayed',
        }),
        '/api/v1/runs/kaseki-303/artifacts': createJsonResponse({
          id: 'kaseki-303',
          runStatus: 'failed',
          artifactCount: 3,
          recommended: ['failure.json'],
          artifacts: [
            { name: 'failure.json', available: true, contentType: 'application/json', size: 100 },
            { name: 'pending-summary.md', available: true, contentType: 'text/markdown', size: 0 },
            { name: 'missing.txt', available: false, contentType: 'text/plain', size: 0 },
          ],
        }),
      }),
    });

    clickSelector(document, '[data-probe="/api/v1/preflight"]');
    await waitFor(document, () => expectTextContains(document, '#output', '"checkCount": 2'));
    expectTextContains(document, '#output', '"currentDiagnostics"');
    expectTextContains(document, '#output', '"startupDiagnostics"');
    expectTextContains(document, '#output', 'Historical startup diagnostics only');
    expectTextContains(document, '#output', '"failedChecks"');
    expectTextNotContains(document, '#output', 'large nested payload');
    expectTextContains(document, '#response-summary', 'Startup diagnostics');

    openFullResults(document, 'kaseki-303');
    await waitFor(document, () => expectDialogOpen(document, '#full-results-modal', true));
    clickSelector(document, '.tab-btn[data-tab="artifacts"]');
    await waitFor(document, () => expectTextContains(document, '#artifacts-output', 'failure.json'));
    expectTextNotContains(document, '#artifacts-output', 'pending-summary.md');
    expectTextNotContains(document, '#artifacts-output', 'missing.txt');
    expectTextContains(document, '#output', '"path": "/api/v1/preflight"');
    expectTextNotContains(document, '#output', '"availableArtifacts"');
  });

  test('shows shared API guidance when an artifact request is forbidden', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/runs/kaseki-304/status': createJsonResponse({ id: 'kaseki-304', status: 'completed' }),
        '/api/v1/runs/kaseki-304/artifacts': createJsonResponse({
          artifacts: [{ name: 'report.json', available: true, contentType: 'application/json', size: 100 }],
        }),
        '/api/v1/results/kaseki-304/report.json': createJsonResponse({
          title: 'Forbidden',
          status: 403,
          detail: 'The request is not allowed by the API service.',
          requestId: 'artifact-forbidden-request',
        }, 403),
      }),
    });

    openFullResults(document, 'kaseki-304');
    clickSelector(document, '.tab-btn[data-tab="artifacts"]');
    await waitFor(document, () => expect(document.querySelectorAll('#artifacts-output .artifact-item')).toHaveLength(1));
    clickSelector(document, '#artifacts-output .artifact-item');

    await waitFor(document, () => expectTextContains(document, '#artifacts-output', 'Ask the API operator to review access'));
    expectTextNotContains(document, '#artifacts-output', 'KASEKI_API_KEY_SCOPES');
    expectTextContains(document, '#artifacts-output', 'artifact-forbidden-request');
    expect(document.querySelectorAll('#artifacts-output .artifact-item')).toHaveLength(1);
  });

  test('renders gateway failures with retry guidance', async () => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/validate': createJsonResponse({
          isValid: true,
          checks: [{ name: 'repo-reachable', status: 'pass', message: 'ok' }],
        }),
        '/api/v1/runs': createTextResponse('Bad Gateway', 502),
      }, createJsonResponse({ runs: [] })),
    });

    inputSelector(document, '#repo-url', 'https://github.com/CyanAutomation/kaseki-agent');
    inputSelector(document, '#task-prompt', 'Inspect the repository and report docs formatting drift.');
    clickSelector(document, '#validate');
    await waitFor(document, () => expect(getElement<HTMLButtonElement>(document, '#submit').disabled).toBe(false));

    clickSelector(document, '#submit');
    await waitFor(document, () => expectTextContains(document, '#state', 'Web gateway'));
    expectTextContains(document, '#output', '"status": 502');
    expectTextContains(document, '#output', 'review the web gateway and controller logs');
    expectTextContains(document, '#output', 'Bad Gateway');
  });

  test.each([
    [400, 'Correct the request', {}],
    [401, 'Enter a valid API bearer token', {}],
    [403, 'Ask the API operator to review access', {}],
    [404, 'Verify the URL and resource ID', {}],
    [409, 'Refresh the current status', {}],
    [413, 'Reduce the request', {}],
    [429, 'Wait 12 seconds', { 'Retry-After': '12' }],
    [500, 'review the controller logs', {}],
    [502, 'review the web gateway and controller logs', {}],
    [418, 'Review the error details', {}],
  ])('shows actionable guidance for HTTP %i responses', async (status, guidance) => {
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: routeResponses({
        '/api/v1/gateway-test?stage=1': createJsonResponse({
          type: 'https://api.kaseki.local/errors#test',
          title: 'Test error',
          status,
          detail: 'A useful server detail',
          requestId: 'request-http-error',
        }, status, status === 429 ? { 'Retry-After': '12' } : {}),
      }, createJsonResponse({ runs: [] })),
    });

    click(healthCheckButton(document, 'API Connection'));

    await waitFor(document, () => expectTextContains(document, '#response-summary', guidance));
    expectTextContains(document, '#response-summary', 'A useful server detail');
    expectTextContains(document, '#response-summary', 'request-http-error');
    expectTextContains(document, '#output', '"status": ' + String(status));
  });

  test.each([
    ['network failure', () => Promise.reject(new Error('offline')), 'Could not reach the controller', 'Check the API URL, network, and controller health'],
    ['timeout', () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 'Request timed out', 'controller state may be unknown'],
  ])('shows next steps for a %s', async (_name, failure, title, guidance) => {
    const probePath = '/api/v1/gateway-test?stage=1';
    const { document } = await renderConsole({
      storedToken: 'token12345',
      fetchHandler: (path) => path === probePath
        ? failure()
        : createJsonResponse({ runs: [] }),
    });

    click(healthCheckButton(document, 'API Connection'));

    await waitFor(document, () => expectTextContains(document, '#response-summary', title));
    expectTextContains(document, '#response-summary', guidance);
    expectTextContains(document, '#output', '"status": null');
  });
});
