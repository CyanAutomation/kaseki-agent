function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character] || character;
  });
}

export interface AccessibleStatusRegionOptions {
  id: string;
  className: string;
  initialText: string;
}

/** A reusable polite status primitive for concise updates that should be announced. */
export function renderAccessibleStatusRegion(options: AccessibleStatusRegionOptions): string {
  return `<p class="${escapeHtml(options.className)}" id="${escapeHtml(options.id)}" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(options.initialText)}</p>`;
}

export interface TextDisclosureOptions {
  id: string;
  className: string;
  summary: string;
  contentId: string;
  contentClassName: string;
  initialText: string;
}

/** A reusable disclosure for text that remains browseable without live announcements. */
export function renderTextDisclosure(options: TextDisclosureOptions): string {
  return `<details class="${escapeHtml(options.className)}" id="${escapeHtml(options.id)}"><summary>${escapeHtml(options.summary)}</summary><pre class="${escapeHtml(options.contentClassName)}" id="${escapeHtml(options.contentId)}">${escapeHtml(options.initialText)}</pre></details>`;
}

export interface NativeModalDialogOptions {
  id: string;
  className: string;
  titleId: string;
  title: string;
  closeButtonId: string;
  closeLabel: string;
  bodyHtml: string;
}

/**
 * Renders a native modal shell. `bodyHtml` must be trusted static markup; render
 * all request or artifact data with DOM text APIs after the dialog is opened.
 */
export function renderNativeModalDialog(options: NativeModalDialogOptions): string {
  return `<dialog class="${escapeHtml(options.className)}" id="${escapeHtml(options.id)}" aria-labelledby="${escapeHtml(options.titleId)}" closedby="any"><div class="modal-content"><div class="modal-header"><h2 class="modal-title" id="${escapeHtml(options.titleId)}">${escapeHtml(options.title)}</h2><button class="button button-quiet modal-close" id="${escapeHtml(options.closeButtonId)}" type="button" aria-label="${escapeHtml(options.closeLabel)}" autofocus>✕</button></div>${options.bodyHtml}</div></dialog>`;
}
