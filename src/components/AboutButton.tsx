import * as Dialog from '@radix-ui/react-dialog';
import { InfoCircle, Xmark } from 'iconoir-react';

/** The house "Made by FintonLabs" credit: a small button in the rail footer opening a short panel. */
export function AboutButton() {
  return (
    <Dialog.Root>
      <Dialog.Trigger className="icon-btn h-7 w-7" aria-label="About this app" title="About Ostler">
        <InfoCircle width={16} height={16} strokeWidth={1.8} aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel max-w-sm" aria-describedby="about-desc">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <img src="/favicon.svg" alt="" width={36} height={36} />
              <Dialog.Title className="text-lg font-semibold tracking-tight">Ostler {__OSTLER_VERSION__}</Dialog.Title>
            </div>
            <Dialog.Close className="icon-btn" aria-label="Close">
              <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
            </Dialog.Close>
          </div>
          <p id="about-desc" className="text-sm">
            Pick exactly which MCP servers Claude gets, see what each one gives the model, and trace every run.
          </p>
          <p className="mt-4 text-sm">
            Made by{' '}
            <a className="font-medium text-accent underline underline-offset-2" href="https://fintonlabs.com" target="_blank" rel="noopener">
              FintonLabs
            </a>
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
