import type { NativeModalDialogOptions } from './kaseki-api-web-ui-components';
import { trustedHtml } from './kaseki-api-web-ui-components';

const trustedOptions: NativeModalDialogOptions = {
  id: 'dialog',
  className: 'modal',
  titleId: 'dialog-title',
  title: 'Dialog',
  closeButtonId: 'close-dialog',
  closeLabel: 'Close',
  trustedBodyHtml: trustedHtml`<div>Static content</div>`,
};
void trustedOptions;

const rawBodyHtml: string = '<div>Untrusted content</div>';
const untrustedOptions: NativeModalDialogOptions = {
  id: 'dialog',
  className: 'modal',
  titleId: 'dialog-title',
  title: 'Dialog',
  closeButtonId: 'close-dialog',
  closeLabel: 'Close',
  // @ts-expect-error Raw strings do not satisfy the TrustedHtml brand.
  trustedBodyHtml: rawBodyHtml,
};
void untrustedOptions;
