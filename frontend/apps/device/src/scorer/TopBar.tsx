import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeviceSelf } from "../deviceApi";

const LANGUAGES = ["en", "zh"] as const;

/** The bar on every scorer screen (spec §3): the field choice, the offline
 * banner and the ⚙ menu (My field, Language, the device name). */
export function TopBar({
  device,
  fieldLabel,
  onChangeField,
  unreachable,
}: {
  device: DeviceSelf;
  /** "Field 2", "All fields", or null when no field is chosen yet. */
  fieldLabel: string | null;
  /** Asks the field question again; absent when there is no session. */
  onChangeField: (() => void) | null;
  unreachable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <header className="scorer-topbar">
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
        <div className="scorer-menu__group" role="group" aria-label={t("scorer.language")}>
          <span className="scorer-menu__label">{t("scorer.language")}</span>
          {LANGUAGES.map((lng) => (
            <button
              key={lng}
              type="button"
              className="scorer-menu__item"
              aria-pressed={i18n.language === lng}
              onClick={() => void i18n.changeLanguage(lng)}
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
