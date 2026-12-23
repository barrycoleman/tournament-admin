import { useTranslation } from "react-i18next";
import { Kbd } from "../components/Kbd";

const ROWS: { keys: string[]; label: string }[] = [
  { keys: ["Space"], label: "space" },
  { keys: ["E"], label: "endEarly" },
  { keys: ["S"], label: "score" },
  { keys: ["N"], label: "change" },
  { keys: ["V"], label: "violations" },
  { keys: ["1", "2", "3", "4"], label: "screens" },
  { keys: ["?"], label: "legend" },
];

export function ShortcutLegend({ open }: { open: boolean }) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <section className="panel" role="region" aria-label={t("matchControl.shortcuts.heading")}>
      <h2>{t("matchControl.shortcuts.heading")}</h2>
      <dl className="shortcut-legend">
        {ROWS.map((row) => (
          <div key={row.label} className="shortcut-legend__row">
            <dt>
              {row.keys.map((key) => (
                <Kbd key={key} readable>{key}</Kbd>
              ))}
            </dt>
            <dd>{t(`matchControl.shortcuts.${row.label}`)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
