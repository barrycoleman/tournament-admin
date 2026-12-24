import { useLayoutEffect, useState } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import { matchChips, type Chip } from "./rules";
import type { MatchViolationsSummary, TeamSummary, TeamTotals, ViolationTeam } from "./types";
import { ViolationMarker } from "./ViolationMarker";

export type WorkspaceSource =
  | {
      kind: "match";
      matchId: number;
      matchLabel: string;
      fieldName: string;
      summary: MatchViolationsSummary;
      /** Alliance id to its station colour. */
      stations: Record<number, "red" | "blue" | string>;
    }
  | { kind: "teams"; teams: ViolationTeam[]; totals: Map<number, TeamTotals> };

interface Props {
  source: WorkspaceSource;
  teams: Map<number, ViolationTeam>;
  selectedId: number | null;
  onSelect(teamId: number): void;
  /** Runs after every render of the rows (a search included), before paint: the workspace
   * places the narrow layout's panel after the selected row here. */
  afterRender?(): void;
  t: ScoresheetTranslate;
}

export function teamOf(teams: Map<number, ViolationTeam>, id: number): ViolationTeam {
  return teams.get(id) ?? { id, number: String(id), name: "" };
}

export function chipText(chip: Chip, t: ScoresheetTranslate): string {
  if (chip.kind === "yellow") return t("violations.workspace.chip.yellow");
  if (chip.kind === "major") {
    return chip.count > 1
      ? t("violations.workspace.chip.majorMany", { label: chip.label, n: chip.count })
      : t("violations.workspace.chip.major", { label: chip.label });
  }
  return t("violations.workspace.chip.minor", { label: chip.label, count: chip.count, threshold: chip.threshold });
}

/** A team's chips: current minors (warning style at the threshold), majors, a yellow card. */
export function ChipList({ chips, t }: { chips: Chip[]; t: ScoresheetTranslate }) {
  return (
    <>
      {chips.map((chip) => (
        <span
          key={`${chip.kind}${chip.typeId ?? ""}`}
          className={`violations-chip violations-chip--${chip.kind}${chip.warn ? " violations-chip--warn" : ""}`}
        >
          {chip.warn ? (
            <span className="violations-chip__warn" aria-hidden="true">
              {"\u26A0 "}
            </span>
          ) : null}
          {chipText(chip, t)}
        </span>
      ))}
    </>
  );
}

function teamTitle(team: ViolationTeam, t: ScoresheetTranslate): string {
  return t("violations.sheet.title", { number: team.number, name: team.name }).trim();
}

/** The teams to pick from: a match's alliances, or a searchable list of every team. In the
 * narrow layout the workspace places the selected team's panel right after its row. */
export function TeamRows({ source, teams, selectedId, onSelect, afterRender, t }: Props) {
  const [query, setQuery] = useState("");
  useLayoutEffect(() => afterRender?.());

  function matchRow(team: ViolationTeam, summary: TeamSummary) {
    const chips = matchChips(summary);
    const note = summary.latest_note?.text ?? null;
    const name = [
      teamTitle(team, t),
      ...chips.map((chip) => chipText(chip, t)),
      ...(note ? [t("violations.workspace.row.note")] : []),
    ].join(t("violations.workspace.row.separator"));
    const selected = team.id === selectedId;
    return (
      <button
        key={team.id}
        type="button"
        className={`violations-team-row${selected ? " violations-team-row--selected" : ""}`}
        aria-pressed={selected}
        aria-label={name}
        data-team-id={team.id}
        onClick={() => onSelect(team.id)}
      >
        <span className="violations-team-row__title">{teamTitle(team, t)}</span>
        {/* One detail line, always there (a non-breaking space when empty), so a note never changes the row's shape. */}
        <span className="violations-team-row__line">
          <ChipList chips={chips} t={t} />
          {note ? <span className="violations-team-row__note">{`· ${note}`}</span> : chips.length === 0 ? "\u00A0" : null}
        </span>
      </button>
    );
  }

  if (source.kind === "match") {
    const alliances = [...new Set(source.summary.teams.map((row) => row.alliance_id))];
    return (
      <div className="violations-rows">
        {alliances.map((allianceId) => {
          const station = source.stations[allianceId] ?? "";
          const heading =
            station === "red" || station === "blue" ? t(`violations.workspace.alliance.${station}`) : station;
          return (
            <div key={allianceId} className={`violations-alliance violations-alliance--${station}`}>
              {heading ? <h3 className="violations-alliance__heading">{heading}</h3> : null}
              <div className="violations-alliance__rows">
                {source.summary.teams
                  .filter((row) => row.alliance_id === allianceId)
                  .map((row) => matchRow(teamOf(teams, row.team_id), row.summary))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const shown = source.teams.filter(
    (team) => needle === "" || team.number.toLowerCase().includes(needle) || team.name.toLowerCase().includes(needle),
  );
  return (
    <div className="violations-rows violations-rows--teams">
      <input
        type="search"
        className="violations-search"
        aria-label={t("violations.workspace.search")}
        placeholder={t("violations.workspace.search")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {shown.length === 0 ? <p className="violations-rows__empty">{t("violations.workspace.noTeams")}</p> : null}
      <div className="violations-alliance__rows">
        {shown.map((team) => {
          const selected = team.id === selectedId;
          const totals = source.totals.get(team.id);
          return (
            <button
              key={team.id}
              type="button"
              className={`violations-team-row${selected ? " violations-team-row--selected" : ""}`}
              aria-pressed={selected}
              data-team-id={team.id}
              onClick={() => onSelect(team.id)}
            >
              <span className="violations-team-row__title">{teamTitle(team, t)}</span>
              {totals ? <ViolationMarker summary={totals} t={t} showCount /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

