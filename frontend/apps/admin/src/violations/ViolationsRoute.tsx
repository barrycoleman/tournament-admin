import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useEvent } from "../orientation/useOrientationData";
import { EntriesTab, NO_ENTRY_FILTERS, type EntryFilters } from "./EntriesTab";
import { TeamsViolationsDialog } from "./MatchViolationsDialog";
import { TeamsTab } from "./TeamsTab";
import { TypesPanel } from "./TypesPanel";
import { useViolationTimeFormat, useViolationsAdmin } from "./useViolationsAdmin";

const TABS = ["entries", "teams", "types"] as const;
type Tab = (typeof TABS)[number];

/** /violations: three tabs (violations record flow spec, "Admin"). Entries: every entry,
 * newest first, with filters and a "⋯" menu per row. Teams: totals and notes; a team
 * opens its panel in a dialog, to record outside a match. Types: the types list. */
export function ViolationsRoute() {
  const { t } = useTranslation();
  const formatTime = useViolationTimeFormat();
  const [filters, setFilters] = useState<EntryFilters>(NO_ENTRY_FILTERS);
  const data = useViolationsAdmin(filters.matchId === "" ? null : Number(filters.matchId));
  const activeSessionId = useEvent().data?.active_session_id ?? null;
  const [tab, setTab] = useState<Tab>("entries");
  const [team, setTeam] = useState("");
  const [teamDialog, setTeamDialog] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idPrefix = useId();
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ entries: null, teams: null, types: null });

  const teamById = useMemo(() => new Map((data.teams ?? []).map((row) => [row.id, row])), [data.teams]);
  const label = (teamId: number) => teamById.get(teamId)?.number ?? String(teamId);
  const matchesTeam = (teamId: number) => {
    const needle = team.trim().toLowerCase();
    if (!needle) return true;
    const row = teamById.get(teamId);
    return `${row?.number ?? ""} ${row?.name ?? ""}`.toLowerCase().includes(needle);
  };

  if (data.failed) return <p className="alert alert-danger" role="alert">{t("violations.page.loadFailed")}</p>;
  if (!data.entries || !data.types || !data.teams) return <p>{t("violations.page.loading")}</p>;

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  // The team search is shared by the Entries and Teams tabs.
  const teamSearch = (
    <label className="field">
      <span className="field__label">{t("violations.page.team")}</span>
      <input
        className="input"
        type="search"
        value={team}
        placeholder={t("violations.page.teamPlaceholder")}
        onChange={(event) => setTeam(event.target.value)}
      />
    </label>
  );

  return (
    <div className="violations-page">
      <h1>{t("violations.page.title")}</h1>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}

      <div className="division-tabs" role="tablist" aria-label={t("violations.page.title")} onKeyDown={onTabKey}>
        {TABS.map((id) => (
          <button
            key={id}
            ref={(element) => {
              tabRefs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={tab === id ? 0 : -1}
            className="division-tabs__tab"
            onClick={() => setTab(id)}
          >
            {t(`violations.page.tabs.${id}`)}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-tab-${tab}`}>
        {tab === "entries" && (
          <EntriesTab
            data={data}
            entries={data.entries}
            types={data.types}
            filters={filters}
            onFiltersChange={setFilters}
            teamSearch={teamSearch}
            teamLabel={label}
            matchesTeam={matchesTeam}
            formatTime={formatTime}
            onError={setError}
          />
        )}
        {tab === "teams" && (
          <TeamsTab
            data={data}
            teams={data.teams}
            teamSearch={teamSearch}
            teamLabel={label}
            matchesTeam={matchesTeam}
            formatTime={formatTime}
            onOpenTeam={setTeamDialog}
            onError={setError}
          />
        )}
        {tab === "types" && (
          <TypesPanel
            active={data.types.filter((type) => !type.archived)}
            archived={data.types.filter((type) => type.archived)}
            patch={data.patchType}
          />
        )}
      </div>

      {teamDialog !== null && (
        <TeamsViolationsDialog
          teamId={teamDialog}
          sessionId={activeSessionId}
          totals={data.totals}
          connected={data.connected}
          onClose={() => setTeamDialog(null)}
        />
      )}
    </div>
  );
}
