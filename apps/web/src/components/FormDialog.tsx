import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * What a section shares with its dialogs: the failure of its last change, shown inside the
 * open dialog instead of behind it, and a callback that tells the section a dialog is open.
 */
export type DialogHost = { failure: ReactNode; onOpenChange: (open: boolean) => void };
export const DialogHostContext = createContext<DialogHost>({ failure: null, onOpenChange: () => undefined });

/**
 * Keeps the failure of a section on the page or in its open dialog, never in both.
 * `clearFailure` runs when a dialog opens or closes, so no stale failure carries over.
 */
export function useDialogHost(failure: ReactNode, clearFailure: () => void) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const host: DialogHost = {
    failure,
    onOpenChange: (open) => {
      setDialogOpen(open);
      clearFailure();
    },
  };
  return { host, pageFailure: dialogOpen ? null : failure };
}

type Props = {
  /** Label of the button that opens the dialog. */
  openLabel: string;
  /** Names the opening button for assistive technology when the visible label is short. */
  openAccessibleLabel?: string;
  /** `primary` for the main action of a section; the rest open from a quieter button. */
  variant?: 'primary' | 'secondary';
  title: string;
  /** The form; `close` ends the dialog, for instance after a successful request. */
  children: (close: () => void) => ReactNode;
};

/**
 * A button that opens a form in a modal dialog (user request of 2026-12-23): the page shows
 * what is recorded, and a form appears only when the person asks for it. The form mounts on
 * each opening, so its fields start fresh. Escape and "Cancelar" close it.
 */
export function FormDialog({ openLabel, openAccessibleLabel, variant = 'secondary', title, children }: Props) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const { failure, onOpenChange } = useContext(DialogHostContext);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    onOpenChange(true);
    const field = panel.current?.querySelector<HTMLElement>('input, select, textarea');
    (field ?? panel.current?.querySelector<HTMLElement>('button'))?.focus();
    const button = trigger.current;
    return () => {
      onOpenChange(false);
      button?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per opening
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={variant === 'secondary' ? 'secondary' : undefined}
        aria-label={openAccessibleLabel}
        onClick={() => setOpen(true)}
      >
        {openLabel}
      </button>
      {open && (
        <div className="dialog-backdrop">
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="dialog stack"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                close();
              }
            }}
          >
            <div className="dialog-header">
              <h3 id={titleId}>{title}</h3>
              <button type="button" className="secondary" onClick={close}>
                Cancelar
              </button>
            </div>
            {failure}
            {children(close)}
          </div>
        </div>
      )}
    </>
  );
}
