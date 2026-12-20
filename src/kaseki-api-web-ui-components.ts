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

declare const trustedHtmlBrand: unique symbol;

/** HTML authored in a static template; any interpolated values are escaped. */
export type TrustedHtml = string & { readonly [trustedHtmlBrand]: true };

export function trustedHtml(
  strings: TemplateStringsArray,
  ...values: readonly (string | number | boolean | null | undefined)[]
): TrustedHtml {
  let result = '';
  for (let index = 0; index < strings.length; index += 1) {
    result += strings[index];
    if (index < values.length) result += escapeHtml(String(values[index]));
  }
  return result as TrustedHtml;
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
  trustedBodyHtml: TrustedHtml;
}

/**
 * Renders a native modal shell. The body must come from `trustedHtml`, which
 * escapes interpolations so request or artifact data cannot become markup.
 */
export function renderNativeModalDialog(options: NativeModalDialogOptions): string {
  return `<dialog class="${escapeHtml(options.className)}" id="${escapeHtml(options.id)}" aria-labelledby="${escapeHtml(options.titleId)}" closedby="any"><div class="modal-content"><div class="modal-header"><h2 class="modal-title" id="${escapeHtml(options.titleId)}">${escapeHtml(options.title)}</h2><button class="button button-quiet modal-close" id="${escapeHtml(options.closeButtonId)}" type="button" aria-label="${escapeHtml(options.closeLabel)}" autofocus>✕</button></div>${options.trustedBodyHtml}</div></dialog>`;
}
