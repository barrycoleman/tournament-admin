import { useEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  /** id of the element that names the dialog (usually its heading). */
  labelledBy: string;
  /** Escape, or any other browser-initiated cancel. The caller unmounts the modal. */
  onCancel: () => void;
  children: ReactNode;
  /** Extra classes beside `dialog`, for a dialog that needs its own size. */
  className?: string;
  /** Where focus goes when the dialog opens itself again after the browser closed it
   * (see below); by default, the element that had focus when the cancel came, if it
   * is still there. */
  focusAfterReopen?: (dialog: HTMLDialogElement) => HTMLElement | null;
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
export function Modal({ labelledBy, onCancel, children, className, focusAfterReopen }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const focusAfterReopenRef = useRef(focusAfterReopen);
  focusAfterReopenRef.current = focusAfterReopen;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();

    let focusAtCancel: HTMLElement | null = null;
    function handleCancel(event: Event) {
      // Keep the dialog open until the caller unmounts it, so React state
      // stays the one source of truth for whether it's showing.
      event.preventDefault();
      focusAtCancel = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onCancelRef.current();
    }
    dialog.addEventListener("cancel", handleCancel);

    // Escape is handled here, on its keydown, and the keydown's default (the
    // browser's close request) is cancelled. Otherwise a second Escape with no
    // click between gets a cancel event that can't be prevented, and the
    // browser closes the dialog itself. An Escape a nested dialog or a control
    // inside already handled (it called preventDefault) is left alone.
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      const inside = target !== null && target.closest("dialog") === dialog;
      // Focus can drop to the body (a form that had it was removed): then only the one open dialog acts.
      const fromBody = target === document.body && document.querySelectorAll("dialog[open]").length === 1 && dialog!.open;
      if (!inside && !fromBody) return;
      event.preventDefault();
      onCancelRef.current();
    }
    document.addEventListener("keydown", handleKeyDown);

    // Any other close request the browser won't let us cancel closes the dialog
    // itself; while it is still mounted it opens again, puts focus back, and
    // raises any modal opened inside it (which showModal() would bury) above it.
    function handleClose() {
      if (dialog!.open) return;
      dialog!.showModal();
      const wanted =
        focusAfterReopenRef.current?.(dialog!) ??
        (focusAtCancel?.isConnected && dialog!.contains(focusAtCancel) ? focusAtCancel : null);
      wanted?.focus();
      for (const nested of dialog!.querySelectorAll<HTMLDialogElement>("dialog[open]")) {
        nested.close();
        nested.showModal();
      }
    }
    dialog.addEventListener("close", handleClose);

    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      document.removeEventListener("keydown", handleKeyDown);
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
