import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeviceSelf } from "../deviceApi";
import { LANGUAGES, chooseLanguage } from "../language";

/** The bar on every scorer screen (spec §3): the field choice, the offline
 * banner and the ⚙ menu (My field, Skills… off a skills field, Language, the
 * device name). */
export function TopBar({
  device,
  fieldLabel,
  onChangeField,
  onSkills = null,
  onTeams = null,
  unreachable,
}: {
  device: DeviceSelf;
  /** "Field 2", "All fields", or null when no field is chosen yet. */
  fieldLabel: string | null;
  /** Asks the field question again; absent when there is no session. */
  onChangeField: (() => void) | null;
  /** Asks for a skills field only; absent on a skills field or with none in the session. */
  onSkills?: (() => void) | null;
  /** Opens the searchable team list for violations; absent without a session. */
  onTeams?: (() => void) | null;
  unreachable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const barRef = useRef<HTMLElement>(null);

  // The bar is sticky and grows when the offline banner shows; sticky strips
  // below it (the clock bar, the skills strip) read its height from this variable.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return undefined;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--scorer-topbar-height", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--scorer-topbar-height");
    };
  }, []);

  // An open menu closes on a tap anywhere outside the bar, or on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <header className="scorer-topbar" ref={barRef}>
      <div className="scorer-topbar__row">
        {fieldLabel !== null && onChangeField ? (
          <button type="button" className="scorer-topbar__field" data-testid="scorer-field-button" onClick={onChangeField}>
            {fieldLabel} ▾
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="scorer-topbar__gear"
          aria-label={t("scorer.settings")}
          aria-expanded={open}
          aria-controls="scorer-menu"
          onClick={() => setOpen((o) => !o)}
        >
          ⚙
        </button>
      </div>
      {unreachable && (
        <p className="scorer-topbar__offline" role="status">
          {t("unreachable")}
        </p>
      )}
      <div id="scorer-menu" className="scorer-menu" data-testid="scorer-menu" hidden={!open}>
        {onChangeField && (
          <button
            type="button"
            className="scorer-menu__item"
            onClick={() => {
              setOpen(false);
              onChangeField();
            }}
          >
            {t("scorer.myField")}
          </button>
        )}
        {onSkills && (
          <button
            type="button"
            className="scorer-menu__item"
            onClick={() => {
              setOpen(false);
              onSkills();
            }}
          >
            {t("scorer.skillsEntry")}
          </button>
        )}
        {onTeams && (
          <button
            type="button"
            className="scorer-menu__item"
            onClick={() => {
              setOpen(false);
              onTeams();
            }}
          >
            {t("scorer.teamsMenu")}
          </button>
        )}
        <div className="scorer-menu__group" role="group" aria-label={t("scorer.language")}>
          <span className="scorer-menu__label">{t("scorer.language")}</span>
          {LANGUAGES.map((lng) => (
            <button
              key={lng}
              type="button"
              className="scorer-menu__item"
              aria-pressed={i18n.language === lng}
              onClick={() => void chooseLanguage(lng)}
            >
              {t(`scorer.languageNames.${lng}`)}
            </button>
          ))}
        </div>
        <p className="scorer-menu__device">
          <span className="scorer-menu__device-name">{device.name}</span>
          <span className="scorer-menu__device-role">{t(`roles.${device.role}`, { defaultValue: device.role })}</span>
        </p>
      </div>
    </header>
  );
}
