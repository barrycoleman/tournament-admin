import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Modal } from "../../src/components/Modal";

function Harness({ onCancel = () => {} }: { onCancel?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Modal
          labelledBy="modal-heading"
          onCancel={() => {
            onCancel();
            setOpen(false);
          }}
        >
          <h2 id="modal-heading">Delete it?</h2>
          <button>Delete</button>
          <button data-autofocus onClick={() => setOpen(false)}>
            Cancel
          </button>
        </Modal>
      )}
    </div>
  );
}

describe("Modal", () => {
  it("opens as a named modal dialog and focuses the data-autofocus element", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    const dialog = screen.getByRole("alertdialog", { name: "Delete it?" });
    expect(dialog).toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("routes the browser's cancel (Escape) to onCancel instead of closing itself", () => {
    const onCancel = vi.fn();
    render(<Harness onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    const dialog = screen.getByRole("alertdialog");
    const cancelEvent = new Event("cancel", { cancelable: true });
    act(() => {
      dialog.dispatchEvent(cancelEvent);
    });

    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("returns focus to the element that opened it once it closes", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("handles Escape on its keydown and cancels the browser's close request", () => {
    const onCancel = vi.fn();
    render(<Harness onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const notCancelled = fireEvent.keyDown(screen.getByRole("button", { name: "Delete" }), { key: "Escape" });
    expect(notCancelled).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("leaves an Escape alone when a nested dialog or a control inside already handled it", () => {
    const onCancel = vi.fn();
    render(
      <Modal labelledBy="x" onCancel={onCancel}>
        <h2 id="x">Outer</h2>
        <button onKeyDown={(event) => event.key === "Escape" && event.preventDefault()}>Menu</button>
        <dialog open>
          <button>Stay</button>
        </dialog>
      </Modal>
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Stay" }), { key: "Escape" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Menu" }), { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("opens itself again when the browser closes it while mounted, keeps the intended focus and raises a nested dialog", () => {
    // An uncancellable cancel (no click since the last close request) closes the dialog in the browser.
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    render(
      <Modal labelledBy="x" onCancel={() => {}} focusAfterReopen={(dialog) => dialog.querySelector<HTMLElement>("#heading")}>
        <h2 id="x">Still here</h2>
        <button>First</button>
        <h3 id="heading" tabIndex={-1}>Panel</h3>
        <dialog className="nested" open>
          <button>Keep as minor</button>
        </dialog>
      </Modal>
    );
    const outer = document.querySelector("dialog.dialog") as HTMLDialogElement;
    const nested = document.querySelector("dialog.nested") as HTMLDialogElement;
    showModal.mockClear();
    act(() => {
      outer.dispatchEvent(new Event("cancel", { cancelable: false }));
      outer.removeAttribute("open");
      outer.dispatchEvent(new Event("close"));
    });
    expect(outer).toHaveAttribute("open");
    expect(nested).toHaveAttribute("open");
    // The outer went back first, then the nested one above it.
    expect(showModal.mock.contexts).toEqual([outer, nested]);
    expect(screen.getByRole("heading", { name: "Panel" })).toHaveFocus();
    showModal.mockRestore();
  });

  it("without a focusAfterReopen, puts focus back on what had it at the cancel", () => {
    render(
      <Modal labelledBy="x" onCancel={() => {}}>
        <h2 id="x">Still here</h2>
        <button>First</button>
        <button>Second</button>
      </Modal>
    );
    const outer = document.querySelector("dialog.dialog") as HTMLDialogElement;
    const first = screen.getByRole("button", { name: "First" });
    const second = screen.getByRole("button", { name: "Second" });
    second.focus();
    act(() => {
      outer.dispatchEvent(new Event("cancel", { cancelable: false }));
      outer.removeAttribute("open");
      // What showModal()'s focusing steps do on reopen.
      first.focus();
      outer.dispatchEvent(new Event("close"));
    });
    expect(second).toHaveFocus();
  });
});
