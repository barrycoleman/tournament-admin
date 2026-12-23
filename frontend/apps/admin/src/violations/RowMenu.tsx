import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

/**
 * An entry row's "⋯" button and its menu (Edit, Delete). Enter or Space on the
 * button opens it with focus on the first item; the arrow keys move between
 * items; Escape closes it and gives focus back to the button. The menu sits in a
 * portal at the button's position, so the table's scroll wrapper never clips it.
 */
export function RowMenu({ label, onEdit, onDelete }: { label: string; onEdit: () => void; onDelete: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-small row-menu__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        // Space would otherwise click on key-up and close the menu it just opened.
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
      >
        ⋯
      </button>
      {open && buttonRef.current && (
        <Menu
          anchor={buttonRef.current}
          onClose={() => setOpen(false)}
          items={[
            { label: t("violations.form.edit"), run: onEdit },
            { label: t("violations.form.delete"), run: onDelete, danger: true },
          ]}
        />
      )}
    </>
  );
}

interface Item {
  label: string;
  run: () => void;
  danger?: boolean;
}

function Menu({ anchor, items, onClose }: { anchor: HTMLElement; items: Item[]; onClose: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, []);

  // Right-aligned under the button, which sits at the row's end; it follows the button when the page scrolls.
  useLayoutEffect(() => {
    function place() {
      const rect = anchor.getBoundingClientRect();
      setPosition({ top: rect.bottom + 4, left: Math.max(8, rect.right - 176) });
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !anchor.contains(target)) onClose();
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [anchor, onClose]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const elements = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const current = elements.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      elements[(current + step + elements.length) % elements.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      elements[event.key === "Home" ? 0 : elements.length - 1]?.focus();
    } else if (event.key === "Tab") {
      onClose();
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="row-menu"
      style={{ top: position.top, left: position.left }}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={`row-menu__item${item.danger ? " row-menu__item--danger" : ""}`}
          onClick={() => {
            onClose();
            // Focus goes back to the button first, so a dialog the item opens returns it there.
            anchor.focus();
            item.run();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body
  );
}
