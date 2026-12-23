/**
 * Accessible modal dialog on the native <dialog> element opened with showModal(): the page behind
 * becomes inert, Escape closes, focus moves inside on open, Tab is kept inside, and focus returns to
 * the element that opened it. Labelled by its title (aria-labelledby) and described by the optional
 * description (aria-describedby).
 *
 * Modals are a last resort (impeccable): prefer a side panel for identity requests and inline
 * messages for results. Use Dialog for confirmations and short forms.
 */
import React, { useEffect, useId, useRef } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import { cn } from './cn';
import { Button } from './Button';
import { InlineMessage } from './InlineMessage';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  /** Called on Escape, the close button, a backdrop click and any footer cancel you wire up */
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** Footer actions, right aligned. Put the primary action last. */
  footer?: React.ReactNode;
  /** sm 400px, md 520px (default), lg 720px */
  size?: 'sm' | 'md' | 'lg';
  /** Element to focus on open. Defaults to [data-autofocus], then the first focusable in the body. */
  initialFocusRef?: React.RefObject<HTMLElement>;
  /** Close when the backdrop is clicked (default true). Turn off while a request is running. */
  closeOnBackdrop?: boolean;
  /** Block Escape and backdrop close, for example while busy */
  dismissible?: boolean;
  /** Danger styling for destructive confirmations */
  tone?: 'default' | 'danger';
  className?: string;
}

const sizeClass = { sm: 'max-w-[400px]', md: 'max-w-[520px]', lg: 'max-w-[720px]' } as const;

export const Dialog: React.FC<DialogProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  initialFocusRef,
  closeOnBackdrop = true,
  dismissible = true,
  tone = 'default',
  className,
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      try {
        dlg.showModal();
      } catch {
        dlg.setAttribute('open', '');
      }
      const target =
        initialFocusRef?.current ??
        dlg.querySelector<HTMLElement>('[data-autofocus]') ??
        bodyRef.current?.querySelector<HTMLElement>(FOCUSABLE) ??
        dlg.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus();
    } else if (!open && dlg.open) {
      dlg.close();
      const back = returnTo.current;
      if (back && document.contains(back)) back.focus();
    }
  }, [open, initialFocusRef]);

  // Close and restore focus if unmounted while open
  useEffect(
    () => () => {
      const dlg = ref.current;
      if (dlg?.open) dlg.close();
      const back = returnTo.current;
      if (back && document.contains(back)) back.focus();
    },
    []
  );

  const onCancel = (e: React.SyntheticEvent) => {
    // Escape: keep React in control of `open`
    e.preventDefault();
    if (dismissibleRef.current) onCloseRef.current();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
      (n) => n.offsetParent !== null || n === document.activeElement
    );
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const onMouseDown = (e: React.MouseEvent<HTMLDialogElement>) => {
    // A press on the dialog element itself (not its content) is a press on the backdrop
    if (e.target === ref.current && closeOnBackdrop && dismissibleRef.current) onCloseRef.current();
  };

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
      className={cn(
        'fixed left-1/2 top-1/2 !m-0 max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-visible rounded-card border-0 bg-transparent p-0 text-ink shadow-float',
        sizeClass[size],
        className
      )}
    >
      {open && (
        <div className="flex max-h-[calc(100vh-4rem)] flex-col rounded-card border border-line bg-surface">
          <div className="flex items-start gap-3 px-5 pt-5">
            {tone === 'danger' && (
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-danger-tint text-danger">
                <TriangleAlert className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-title font-medium text-ink">
                {title}
              </h2>
              {description && (
                <div id={descId} className="mt-1 text-body text-ink-secondary">
                  {description}
                </div>
              )}
            </div>
            {dismissible && (
              <button
                type="button"
                onClick={() => onCloseRef.current()}
                aria-label={`Close dialog: ${title}`}
                className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-ink-secondary transition-colors duration-120 hover:bg-raised hover:text-ink"
              >
                <X className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </div>
          {children ? (
            <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
              {children}
            </div>
          ) : (
            <div ref={bodyRef} className="pb-5" />
          )}
          {footer && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>
          )}
        </div>
      )}
    </dialog>
  );
};

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Name the consequence in plain words */
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** Verb + object, for example "Reset demo data" */
  confirmLabel: string;
  cancelLabel?: string;
  /** danger: red confirm button, cancel is focused first */
  tone?: 'default' | 'danger';
  /** Shows a spinner on the confirm button and blocks closing */
  busy?: boolean;
  /** Error from the last attempt, shown inside the dialog with role="alert" */
  error?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/** Replaces window.confirm(). The caller closes it (open=false) after onConfirm succeeds. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  busy = false,
  error,
  onConfirm,
  onCancel,
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      size="sm"
      tone={tone}
      dismissible={!busy}
      initialFocusRef={tone === 'danger' ? cancelRef : confirmRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button ref={confirmRef} variant={tone === 'danger' ? 'danger' : 'primary'} onClick={() => void onConfirm()} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children || error ? (
        <>
          {children}
          {error && (
            <InlineMessage tone="danger" className={children ? 'mt-3' : undefined}>
              {error}
            </InlineMessage>
          )}
        </>
      ) : null}
    </Dialog>
  );
};
