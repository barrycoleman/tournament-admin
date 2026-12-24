import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TeamTotals } from "@tournament-admin/shared";
import "../../src/i18nSetup";
import type { Team } from "../../src/display/api";
import { MatchList } from "../../src/scorer/MatchList";
import type { ScorerMatch } from "../../src/scorer/useTeamworkData";

const team = (id: number, number: string): Team =>
  ({ id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null }) as Team;
const TEAMS = new Map([team(11, "101A"), team(12, "102B"), team(13, "103C"), team(14, "104D")].map((t) => [t.id, t]));
const Q1 = {
  id: 1, session_id: 1, division_id: null, round_type: "qualification", match_number: 1, label: "Q1", field_id: 5, time_slot: 1,
  scheduled_time: null, status: "scheduled", phase: "not_started", phase_deadline: null, paused: false, remaining_seconds_at_pause: null,
  ended_early: false, remaining_seconds_at_end: null, seconds_left_at_finish: null, is_finals: false,
  alliances: [
    { id: 21, station: "red", team_ids: [11, 12] },
    { id: 22, station: "blue", team_ids: [13, 14] },
  ],
} as unknown as ScorerMatch;
const totals = new Map<number, TeamTotals>([[13, { team_id: 13, yellow_cards: 0, majors: 0, minors: 5, current_minors: 2, at_limit: false }]]);

describe("MatchList violation markers", () => {
  it("puts a team's marker beside its number in the row, not in the Violations button", () => {
    render(
      <MatchList
        matches={[Q1]}
        status={new Map()}
        fieldId={5}
        fieldNames={new Map([[5, "Field 1"]])}
        teamsById={TEAMS}
        myDeviceId={1}
        onOpen={() => {}}
        totals={totals}
        onViolations={vi.fn()}
      />
    );
    const number = screen.getByText("103C");
    const marker = number.closest(".match-row__team")?.querySelector(".violation-marker");
    expect(marker).not.toBeNull();
    expect(marker).toHaveTextContent("2");
    expect(screen.getByText("101A").closest(".match-row__team")?.querySelector(".violation-marker")).toBeNull();
    const button = screen.getByRole("button", { name: "Violations (2)" });
    expect(button.querySelector(".violation-marker")).toBeNull();
    expect(button).toHaveTextContent(/^Violations$/);
  });
});
