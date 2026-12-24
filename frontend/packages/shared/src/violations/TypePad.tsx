import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationType } from "./types";

interface Props {
  types: ViolationType[];
  /** Current minors per type (since the team's latest major of the type). */
  counts: Map<number, number>;
  /** Majors per type for this team. */
  majors: Map<number, number>;
  mode: "minor" | "major";
  busy: boolean;
  onTap(type: ViolationType): void;
  /** When given, the pad ends with a quiet "+ New type" tile. */
  onNewType?: () => void;
  /** Whether the New type form is open (the tile's aria-expanded). */
  newTypeOpen?: boolean;
  t: ScoresheetTranslate;
}

/** The referee's big buttons, one per type: label on top, "2 / 3" below. */
export function TypePad({ types, counts, majors, mode, busy, onTap, onNewType, newTypeOpen, t }: Props) {
  return (
    <div className={`violations-pad${mode === "major" ? " violations-pad--major" : ""}`}>
      {/* Always rendered so the pad never moves when major mode starts. */}
      <p className="violations-pad__caption" aria-live="polite">
        {mode === "major" ? t("violations.pad.majorCaption") : "\u00A0"}
      </p>
      <div className="violations-pad__grid">
        {types.map((type) => {
          const count = counts.get(type.id) ?? 0;
          const n = majors.get(type.id) ?? 0;
          const warn = count >= type.threshold;
          const classes = ["violations-type"];
          if (warn) classes.push("violations-type--warn");
          if (mode === "major") classes.push("violations-type--major");
          const countText =
            n > 0
              ? t(n === 1 ? "violations.pad.countMajor.one" : "violations.pad.countMajor.many", {
                  count,
                  threshold: type.threshold,
                  n,
                })
              : count > type.threshold
                ? t("violations.pad.countOver", { count, threshold: type.threshold })
                : t("violations.pad.count", { count, threshold: type.threshold });
          return (
            <button
              key={type.id}
              type="button"
              data-testid="violation-type-button"
              className={classes.join(" ")}
              aria-label={t("violations.pad.name", { label: type.label, count, threshold: type.threshold })}
              disabled={busy}
              onClick={() => onTap(type)}
            >
              <span className="violations-type__label">{type.label}</span>
              <span className="violations-type__count">
                {countText}
                {warn ? (
                  <span className="violations-type__warn" aria-hidden="true">
                    {" \u26A0"}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
        {onNewType ? (
          <button
            type="button"
            className="violations-type violations-type--new"
            aria-expanded={newTypeOpen ?? false}
            aria-hidden={mode === "major" ? true : undefined}
            tabIndex={mode === "major" ? -1 : undefined}
            disabled={busy || mode === "major"}
            onClick={onNewType}
          >
            {t("violations.pad.newType")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
