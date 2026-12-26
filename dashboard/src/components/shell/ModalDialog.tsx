import { useEffect, useRef, type ReactNode } from 'react';
import './shell.css';

interface ModalDialogProps {
  open: boolean;
  /** The id of the heading inside. It names the dialog. */
  titleId: string;
  onClose: () => void;
  /** While true, Escape and a click on the backdrop do not close it. For a form that is being signed. */
  locked?: boolean;
  /** False for a form with text in it: a click outside must not throw the text away. Escape and the buttons still close it. */
  backdropCloses?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * The native modal `<dialog>`: it keeps the focus inside, closes on Escape, and gives the focus back to the
 * button that opened it. The content is only built while the dialog is open, so it starts fresh every time.
 */
export function ModalDialog({ open, titleId, onClose, locked = false, backdropCloses = true, className = '', children }: ModalDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOnBackdrop = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      // Two menus must not be open at once, and a menu must not stay behind a dialog.
      document.querySelectorAll<HTMLDialogElement>('dialog.sh-pop[open]').forEach((other) => other.close());
      element.showModal();
      element.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    // It must close before it leaves the page. Otherwise the keyboard focus does not go back.
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={`px sh-dialog ${className}`}
      aria-labelledby={titleId}
      // A form behind this dialog (the resolve form) listens for Escape on the document. This dialog is the one that Escape closes.
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
      // Escape asks to close first. A browser may close it anyway when Escape is pressed again, so a locked dialog opens again.
      onCancel={(event) => {
        if (locked) event.preventDefault();
      }}
      onClose={() => {
        if (open && locked) dialog.current?.showModal();
        else if (open) onClose();
      }}
      // A click that starts inside (to select text) and ends on the backdrop must not close it.
      onPointerDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropCloses && !locked && pressedOnBackdrop.current && event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      {open && children}
    </dialog>
  );
}
