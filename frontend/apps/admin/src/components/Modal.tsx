import { useEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  /** id of the element that names the dialog (usually its heading). */
  labelledBy: string;
  /** Escape, or any other browser-initiated cancel. The caller unmounts the modal. */
  onCancel: () => void;
  children: ReactNode;
  /** Extra classes beside `dialog`, for a dialog that needs its own size. */
  className?: string;
}

/**
 * A modal dialog on the native `<dialog>` element opened with
 * `showModal()`, so the browser does the hard parts: the rest of the page
 * becomes inert (no clicking or tabbing behind it), Tab stays inside, and
 * Escape cancels.
 *
 * On open, focus moves to the element marked `data-autofocus` (React's
 * `autoFocus` prop doesn't render the attribute `showModal()` looks for),
 * falling back to the browser's choice: the first focusable element. On
 * close, focus goes back to whatever had it before -- usually the button
 * that opened the dialog -- if that element is still on the page.
 *
 * Mount it to open it and unmount it to close it; there is no `open` prop.
 */
export function Modal({ labelledBy, onCancel, children, className }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();

    function handleCancel(event: Event) {
      // Keep the dialog open until the caller unmounts it, so React state
      // stays the one source of truth for whether it's showing.
      event.preventDefault();
      onCancelRef.current();
    }
    dialog.addEventListener("cancel", handleCancel);
    // Without a click since the last Escape the browser's cancel can't be prevented
    // and it closes the dialog itself; while still mounted, it opens again.
    function handleClose() {
      if (!dialog!.open) dialog!.showModal();
    }
    dialog.addEventListener("close", handleClose);

    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("close", handleClose);
      if (dialog.open) dialog.close();
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  return (
    <dialog ref={dialogRef} className={className ? `dialog ${className}` : "dialog"} role="alertdialog" aria-labelledby={labelledBy}>
      {children}
    </dialog>
  );
}
