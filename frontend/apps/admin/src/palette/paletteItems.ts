import type { TFunction } from "i18next";
import type { LiveMatch } from "@tournament-admin/shared";
import { scoringLinkState, type ScoringOrigin } from "../matchScoring/scoringLink";
import type { SessionRead, TeamSummary } from "../types";

export type PaletteItem = {
  id: string;
  kind: "match" | "team" | "page" | "action";
  label: string;
  detail?: string;
  to: string;
  state?: unknown;
  /** CSS selector to focus once the destination has rendered. */
  focus?: string;
  /** Other strings the search also matches exactly or by prefix (a team's number and name). */
  aliases?: string[];
};

export type PaletteInput = {
  t: TFunction;
  sessions: SessionRead[];
  activeSessionId: number | null;
  matches: LiveMatch[];
  teams: TeamSummary[];
  fieldName: (id: number | null) => string;
  skillsEnabled: boolean;
  inspectionEnabled?: boolean;
  from: ScoringOrigin;
};

export function buildPaletteItems(input: PaletteInput): PaletteItem[] {
  const { t, sessions, activeSessionId, matches, teams, fieldName, skillsEnabled, from } = input;
  const active = sessions.find((s) => s.id === activeSessionId) ?? null;
  const items: PaletteItem[] = [];

  // Pages: every rail link, then every tab of the active session.
  const pages: PaletteItem[] = [];
  const page = (id: string, label: string, to: string) => pages.push({ id: `page:${id}`, kind: "page", label, to });
  page("event", t("shell.eventGameLink"), "/events/setup");
  page("teams", t("shell.teamsDivisionsLink"), "/teams");
  page("devices", t("shell.devicesDisplaysLink"), "/devices");
  page("season-rankings", t("shell.seasonRankingsLink"), "/rankings");
  page("violations", t("shell.violationsLink"), "/violations");
  for (const session of sessions) page(`session-${session.id}`, session.label, `/sessions/${session.id}/today`);
  if (active) {
    page("match-control", t("shell.matchControlLink"), "/match-control");
    if (skillsEnabled) page("skills-control", t("shell.skillsControlLink"), "/skills-control");
  }
  page("new-session", t("shell.newSessionLink"), "/sessions/new");
  page("manage-sessions", t("shell.manageSessionsLink"), "/sessions");
  page("roles", t("shell.rolesLink"), "/settings/roles");
  page("backups", t("shell.backupsLink"), "/backups");
  if (active) {
    const tabs: [string, string, boolean][] = [
      ["today", "sessions.todayTab", true],
      ["setup", "sessions.setupTab", true],
      ["checkin", "sessions.checkinTab", true],
      ["inspection", "sessions.inspectionTab", input.inspectionEnabled === true],
      ["schedule", "sessions.scheduleTab", true],
      ["matches", "sessions.matchesTab", true],
      ["skills", "sessions.skillsTab", skillsEnabled],
      ["rankings", "sessions.rankingsTab", true],
      ["finals", "sessions.finalsTab", true],
      ["awards", "sessions.awardsTab", true],
    ];
    for (const [slug, key, shown] of tabs) {
      if (!shown) continue;
      page(
        `tab-${slug}`,
        t("palette.tabLabel", { tab: t(key), session: active.label }),
        `/sessions/${active.id}/${slug}`
      );
    }
  }

  // The scoring page's Back link names where the palette was opened from.
  let origin = from;
  if (origin.kind === "other" && !origin.label) {
    const here = pages.find((p) => p.to === origin.pathname);
    origin = { ...origin, label: here?.label ?? t("palette.previousPage") };
  }

  if (active) {
    for (const match of matches) {
      items.push({
        id: `match:${match.id}`,
        kind: "match",
        label: match.label,
        detail: fieldName(match.field_id) || undefined,
        to: `/sessions/${active.id}/matches/${match.id}/score`,
        state: scoringLinkState(origin),
      });
    }
  }
  for (const team of teams) {
    items.push({
      id: `team:${team.id}`,
      kind: "team",
      label: `${team.number} ${team.name}`.trim(),
      to: active ? `/sessions/${active.id}/matches?team=${encodeURIComponent(team.number)}` : "/teams",
      aliases: [team.number, team.name],
    });
  }

  const actions: PaletteItem[] = [
    { id: "action:pair", kind: "action", label: t("palette.actions.pair"), to: "/devices", focus: "#pair-code" },
  ];
  if (active) {
    actions.push({
      id: "action:schedule",
      kind: "action",
      label: t("palette.actions.schedule"),
      to: `/sessions/${active.id}/schedule`,
    });
  }
  actions.push(
    { id: "action:teams", kind: "action", label: t("palette.actions.addTeams"), to: "/teams" },
    { id: "action:make-active", kind: "action", label: t("palette.actions.makeActive"), to: "/sessions" },
    {
      id: "action:switch",
      kind: "action",
      label: t("palette.actions.switchEvent"),
      to: from.pathname + (from.search ?? ""),
      focus: "#switch-event",
    }
  );
  return [...items, ...actions, ...pages];
}

function score(item: PaletteItem, query: string): number {
  let best = Infinity;
  for (const text of [item.label, ...(item.aliases ?? []), item.detail ?? ""]) {
    const lower = text.toLowerCase();
    if (lower === query) return 0;
    if (lower.startsWith(query)) best = Math.min(best, 1);
    else if (lower.includes(query)) best = Math.min(best, item.detail === text ? 3 : 2);
  }
  return best;
}

/** Case-insensitive: exact label or alias first, then prefix, then substring. An empty query lists actions and pages only. */
export function searchPalette(items: PaletteItem[], query: string, limit = 12): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") return items.filter((i) => i.kind === "action" || i.kind === "page").slice(0, limit);
  return items
    .map((item, index) => ({ item, index, rank: score(item, q) }))
    .filter((entry) => entry.rank !== Infinity)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.item);
}
