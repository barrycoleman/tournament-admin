import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";
import type { ScoringOrigin } from "../matchScoring/scoringLink";
import { buildPaletteItems, searchPalette, type PaletteItem } from "./paletteItems";
import { usePaletteData } from "./usePaletteData";

const GROUP_ORDER: PaletteItem["kind"][] = ["match", "team", "action", "page"];

/** Focuses `selector` once the destination page has rendered it (it may take a moment to mount). */
function focusWhenPresent(selector: string) {
  let attempts = 0;
  const tick = () => {
    const target = document.querySelector<HTMLElement>(selector);
    if (target) target.focus();
    else if (++attempts < 40) window.setTimeout(tick, 50);
  };
  window.setTimeout(tick, 50);
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const headingId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const data = usePaletteData(true);

  const from: ScoringOrigin = {
    pathname: location.pathname,
    search: location.search || undefined,
    kind: location.pathname === "/match-control" ? "matchControl" : "other",
  };
  const { sessions, activeSessionId, matches, teams, fieldName, skillsEnabled, inspectionEnabled } = data;
  const items = useMemo(
    () =>
      buildPaletteItems({ t, sessions, activeSessionId, matches, teams, fieldName, skillsEnabled, inspectionEnabled, from }),
    [t, sessions, activeSessionId, matches, teams, fieldName, skillsEnabled, inspectionEnabled, from.pathname, from.search, from.kind]
  );
  // Grouped by kind, but best match first within each group, so the first row is the best of the first group.
  const results = useMemo(() => {
    const found = searchPalette(items, query);
    return GROUP_ORDER.flatMap((kind) => found.filter((item) => item.kind === kind));
  }, [items, query]);

  useEffect(() => setActiveIndex(0), [query]);
  const active = results[Math.min(activeIndex, results.length - 1)];
  const optionId = (item: PaletteItem) => `${listId}-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  function choose(item: PaletteItem) {
    onClose();
    navigate(item.to, item.state === undefined ? undefined : { state: item.state });
    if (item.focus) focusWhenPresent(item.focus);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (Math.min(index, results.length - 1) + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active) choose(active);
    }
  }

  return (
    <Modal labelledBy={headingId} onCancel={onClose}>
      <div className="palette">
        <h2 id={headingId} className="visually-hidden">{t("palette.title")}</h2>
        <input
          type="text"
          className="palette__input"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={active ? optionId(active) : undefined}
          aria-autocomplete="list"
          aria-label={t("palette.placeholder")}
          placeholder={t("palette.placeholder")}
          autoComplete="off"
          spellCheck={false}
          data-autofocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <ul id={listId} role="listbox" className="palette__list" aria-label={t("palette.results")}>
          {GROUP_ORDER.map((kind) => {
            const group = results.filter((item) => item.kind === kind);
            if (group.length === 0) return null;
            return [
              <li key={`${kind}-heading`} role="presentation" className="palette__group">
                {t(`palette.groups.${kind}`)}
              </li>,
              ...group.map((item) => (
                <li
                  key={item.id}
                  id={optionId(item)}
                  role="option"
                  aria-selected={item === active}
                  className={item === active ? "palette__option palette__option--active" : "palette__option"}
                  onMouseMove={() => setActiveIndex(results.indexOf(item))}
                  onClick={() => choose(item)}
                >
                  <span>{item.label}</span>
                  {item.detail && <span className="palette__detail">{item.detail}</span>}
                </li>
              )),
            ];
          })}
        </ul>
        {results.length === 0 && <p className="palette__empty" role="status">{t("palette.empty")}</p>}
      </div>
    </Modal>
  );
}

/** Ctrl-K / Cmd-K (or the header button) opens a jump-to box for a match, team, page or common job. */
export function CommandPalette() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <button type="button" className="btn btn-small palette-button" onClick={() => setOpen(true)}>
        {t("palette.open")}
      </button>
      {open && <PaletteDialog onClose={() => setOpen(false)} />}
    </>
  );
}
