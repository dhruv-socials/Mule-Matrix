/**
 * Below 1024px the sidebar collapses into a modal drawer on a native <dialog>: the page behind is
 * inert, Escape and a backdrop click close it, and focus returns to the menu button.
 */
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export const MobileNav: React.FC<{
  id: string;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ id, open, onClose, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      dlg.showModal();
      dlg.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    } else if (!open && dlg.open) {
      dlg.close();
      returnTo.current?.focus();
    }
  }, [open]);

  // Close when the viewport grows past the breakpoint
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => mq.matches && onClose();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      id={id}
      aria-label="Navigation"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="!m-0 h-full max-h-none w-sidebar max-w-none border-0 bg-chrome p-0 lg:hidden"
    >
      {open && (
        <div className="relative h-full">
          {children}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="chrome absolute right-2 top-3 inline-flex h-8 w-8 items-center justify-center rounded-control text-chrome-secondary transition-colors duration-120 hover:bg-white/5 hover:text-chrome-fg"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      )}
    </dialog>
  );
};
