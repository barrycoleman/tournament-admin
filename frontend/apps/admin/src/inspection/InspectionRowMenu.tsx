import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { InspectionStatus } from "@tournament-admin/shared";

/**
 * A Check-In row's inspection menu: Inspect, Field fail (a passed team), Clear
 * field fail (a field-failed team) and History. It renders in a portal at the
 * button's position, because the grid's cells clip anything that overflows them.
 */
export function InspectionRowMenu({
  anchor,
  status,
  inspectTo,
  onFieldFail,
  onClearFieldFail,
  onHistory,
  onClose,
}: {
  anchor: HTMLElement;
  status: InspectionStatus;
  inspectTo: string;
  onFieldFail: () => void;
  onClearFieldFail: () => void;
  onHistory: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect();
    setPosition({ top: rect.bottom + 4, left: rect.left });
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !anchor.contains(target)) onClose();
    }
    function onScroll() {
      onClose();
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, onClose]);

  function choose(action: () => void) {
    onClose();
    action();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      anchor.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(current + step + items.length) % items.length]?.focus();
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
      <Link role="menuitem" className="row-menu__item" to={inspectTo} onClick={onClose}>
        {t("inspection.menu.inspect")}
      </Link>
      {status === "passed" && (
        <button type="button" role="menuitem" className="row-menu__item" onClick={() => choose(onFieldFail)}>
          {t("inspection.menu.fieldFail")}
        </button>
      )}
      {status === "field_fail" && (
        <button type="button" role="menuitem" className="row-menu__item" onClick={() => choose(onClearFieldFail)}>
          {t("inspection.menu.clearFieldFail")}
        </button>
      )}
      <button type="button" role="menuitem" className="row-menu__item" onClick={() => choose(onHistory)}>
        {t("inspection.menu.history")}
      </button>
    </div>,
    document.body
  );
}
