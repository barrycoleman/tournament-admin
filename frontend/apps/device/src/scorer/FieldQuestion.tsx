import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { FieldPurpose, ListedField } from "./scorerApi";

/** "Which field are you on?" (scorer app spec §3.1): teamwork fields by set,
 * then skills fields by set, then "I move around". With `only`, just that
 * purpose's fields are offered ("Skills…" from the ⚙ menu, spec §3.7). */
export function FieldQuestion({
  fields,
  onChoose,
  only,
}: {
  fields: ListedField[];
  onChoose: (choice: number | "roaming") => Promise<boolean>;
  only?: FieldPurpose;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function choose(choice: number | "roaming") {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const ok = await onChoose(choice);
    // A successful choice unmounts this screen.
    if (!ok) {
      setFailed(true);
      setBusy(false);
    }
  }

  const section = (purpose: FieldPurpose, title: string) => {
    const own = fields.filter((field) => field.purpose === purpose);
    if (own.length === 0) return null;
    const setIds = [...new Set(own.map((field) => field.field_set_id))];
    return (
      <section className="field-question__section">
        <h2 className="field-question__purpose">{title}</h2>
        {setIds.map((setId) => {
          const inSet = own.filter((field) => field.field_set_id === setId);
          return (
            <div key={setId} className="field-question__set">
              <h3 className="field-question__set-name">{inSet[0].set_name}</h3>
              <div className="field-question__grid">
                {inSet.map((field) => (
                  <button key={field.id} type="button" className="field-question__field" disabled={busy} onClick={() => void choose(field.id)}>
                    {field.name}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>
    );
  };

  return (
    <section className="field-question" data-testid="field-question">
      <h1 className="field-question__title">{only === "skills" ? t("scorer.whichSkillsField") : t("scorer.whichField")}</h1>
      {failed && (
        <p className="picking__notice" role="status">
          {t("scorer.picking.failed")}
        </p>
      )}
      {only !== "skills" && section("teamwork", t("scorer.teamworkFields"))}
      {only !== "teamwork" && section("skills", t("scorer.skillsFields"))}
      <button type="button" className="field-question__roaming" disabled={busy} onClick={() => void choose("roaming")}>
        {t("scorer.roaming")}
      </button>
    </section>
  );
}
