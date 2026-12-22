import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, type LiveMatch } from "@tournament-admin/shared";
import { useInspectionSettings } from "../inspection/useInspectionSettings";
import { useEvent, useSessions } from "../orientation/useOrientationData";
import { useSkillsSettings } from "../skills/useSkillsSettings";
import type { FieldRead, SessionRead, TeamSummary } from "../types";

export type PaletteData = {
  sessions: SessionRead[];
  activeSessionId: number | null;
  matches: LiveMatch[];
  teams: TeamSummary[];
  fieldName: (id: number | null) => string;
  skillsEnabled: boolean;
  inspectionEnabled: boolean;
};

/** What the palette searches. Teams, matches and fields are only fetched once it has been opened. */
export function usePaletteData(open: boolean): PaletteData {
  const event = useEvent();
  const sessions = useSessions();
  const skills = useSkillsSettings();
  const inspection = useInspectionSettings();
  const activeSessionId = event.data?.active_session_id ?? null;
  const teams = useQuery({
    queryKey: ["teams"],
    queryFn: () => apiRequest<TeamSummary[]>("/api/teams"),
    enabled: open,
  });
  const matches = useQuery({
    queryKey: ["matches", activeSessionId],
    queryFn: () => apiRequest<LiveMatch[]>(`/api/matches?session_id=${activeSessionId}`),
    enabled: open && activeSessionId !== null,
  });
  const fields = useQuery({
    queryKey: ["fields", activeSessionId],
    queryFn: () => apiRequest<FieldRead[]>(`/api/fields?session_id=${activeSessionId}`),
    enabled: open && activeSessionId !== null,
  });
  const fieldList = fields.data;
  const fieldName = useMemo(
    () => (id: number | null) => (fieldList ?? []).find((f) => f.id === id)?.name ?? "",
    [fieldList]
  );
  return {
    sessions: sessions.data ?? [],
    activeSessionId,
    matches: matches.data ?? [],
    teams: teams.data ?? [],
    fieldName,
    skillsEnabled: skills.data?.enabled === true,
    inspectionEnabled: inspection.data !== undefined && inspection.data.mode !== "off",
  };
}
