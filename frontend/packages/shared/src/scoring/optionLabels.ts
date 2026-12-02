import type { ScoresheetField, ScoresheetTranslate, ScoresheetValue } from "../scoresheet";

/**
 * Option labels for a form: the autonomous winner field's red, blue and tie
 * options show the app's translated words; every other option shows as it is.
 */
export function winnerOptionLabel(
  t: ScoresheetTranslate,
  winnerField: string | null | undefined
): (field: ScoresheetField, option: ScoresheetValue) => string {
  return (field, option) => {
    if (winnerField && field.name === winnerField) {
      if (option === "red" || option === "blue") return t(`scoring.station.${option}`, { defaultValue: String(option) });
      if (option === "tie") return t("scoring.tie", { defaultValue: "tie" });
    }
    return String(option);
  };
}
