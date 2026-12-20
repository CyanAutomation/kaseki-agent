import {
  renderAccessibleStatusRegion,
  renderNativeModalDialog,
  renderTextDisclosure,
  trustedHtml,
} from './kaseki-api-web-ui-components';

describe('web console UI components', () => {
  test('renders one concise atomic polite status region and escapes its text', () => {
    expect(renderAccessibleStatusRegion({
      id: 'run-result-status',
      className: 'response-meta',
      initialText: 'Run <completed>',
    })).toBe('<p class="response-meta" id="run-result-status" role="status" aria-live="polite" aria-atomic="true">Run &lt;completed&gt;</p>');
  });

  test('renders inspectable text disclosures without making their contents live', () => {
    expect(renderTextDisclosure({
      id: 'raw-response',
      className: 'raw-response',
      summary: 'Raw controller response',
      contentId: 'output',
      contentClassName: 'response-log empty',
      initialText: '{"status":"idle"}',
    })).toBe('<details class="raw-response" id="raw-response"><summary>Raw controller response</summary><pre class="response-log empty" id="output">{&quot;status&quot;:&quot;idle&quot;}</pre></details>');
  });

  test('renders a named native modal dialog with a reusable close control', () => {
    const dialog = renderNativeModalDialog({
      id: 'full-results-modal',
      className: 'modal',
      titleId: 'modal-title-heading',
      title: 'Full Results',
      closeButtonId: 'modal-close-btn',
      closeLabel: 'Close',
      trustedBodyHtml: trustedHtml`<div class="modal-body">Run details</div>`,
    });

    expect(dialog).toContain('<dialog class="modal" id="full-results-modal" aria-labelledby="modal-title-heading" closedby="any">');
    expect(dialog).toContain('<h2 class="modal-title" id="modal-title-heading">Full Results</h2>');
    expect(dialog).toContain('<button class="button button-quiet modal-close" id="modal-close-btn" type="button" aria-label="Close" autofocus>✕</button>');
    expect(dialog).toContain('<div class="modal-body">Run details</div>');
    expect(dialog).not.toContain('role="dialog"');
    expect(dialog).not.toContain('aria-modal');
  });

  test('escapes interpolated user text in trusted dialog body markup', () => {
    const userText = '<img src=x onerror=alert(1)>';
    const dialog = renderNativeModalDialog({
      id: 'full-results-modal',
      className: 'modal',
      titleId: 'modal-title-heading',
      title: 'Full Results',
      closeButtonId: 'modal-close-btn',
      closeLabel: 'Close',
      trustedBodyHtml: trustedHtml`<div class="modal-body">${userText}</div>`,
    });

    expect(dialog).toContain('<div class="modal-body">&lt;img src=x onerror=alert(1)&gt;</div>');
    expect(dialog).not.toContain(userText);
  });
});
