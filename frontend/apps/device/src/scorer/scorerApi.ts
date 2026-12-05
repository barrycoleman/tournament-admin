import { useContext, useMemo } from "react";
import { ApiError, type ApiRequestOptions, type InspectionDetail, type ScoringRequest } from "@tournament-admin/shared";
import { Unreachable, getJson, readJson, readNullableJson, sendAuthorized } from "../deviceApi";
import { TokenContext, paths, type Field, type FieldSet } from "../display/api";

export type FieldPurpose = "teamwork" | "skills";

/** The field this tablet is bound to in the active session. */
export interface Binding {
  field_id: number;
  field_name: string;
}

/** A field of a session with its set's name and purpose. */
export interface ListedField {
  id: number;
  name: string;
  field_set_id: number;
  set_name: string;
  purpose: FieldPurpose;
}

/** Who has each of a session's matches open, and whether it has a draft. */
export interface MatchScoringStatus {
  match_id: number;
  has_draft: boolean;
  viewer_device_ids: number[];
}

const BINDING = "/api/devices/me/binding";

/** The scorer tablet's requests, all made with the device's own token. */
export function createScorerApi(getToken: () => string) {
  return {
    async getBinding(): Promise<Binding | null> {
      return readNullableJson<Binding>(await sendAuthorized("GET", BINDING, getToken()));
    },
    async setBinding(fieldId: number): Promise<Binding> {
      return readJson<Binding>(await sendAuthorized("PUT", BINDING, getToken(), { field_id: fieldId }));
    },
    async clearBinding(): Promise<void> {
      await sendAuthorized("DELETE", BINDING, getToken());
    },
    /** The session's fields, by set (in id order) and then by field id. */
    async listFields(sessionId: number): Promise<ListedField[]> {
      const [fields, sets] = await Promise.all([
        getJson<Field[]>(paths.fields(sessionId), getToken()),
        getJson<FieldSet[]>(paths.fieldSets(sessionId), getToken()),
      ]);
      const setsById = new Map(sets.map((set) => [set.id, set]));
      return fields
        .filter((field) => setsById.has(field.field_set_id))
        .sort((a, b) => a.field_set_id - b.field_set_id || a.id - b.id)
        .map((field) => {
          const set = setsById.get(field.field_set_id)!;
          return { id: field.id, name: field.name, field_set_id: set.id, set_name: set.name, purpose: set.purpose };
        });
    },
    getScoringStatus(sessionId: number): Promise<MatchScoringStatus[]> {
      return getJson<MatchScoringStatus[]>(`/api/sessions/${sessionId}/scoring-status`, getToken());
    },
    async viewMatch(matchId: number): Promise<void> {
      await sendAuthorized("POST", `/api/matches/${matchId}/viewing`, getToken());
    },
    async leaveMatch(matchId: number): Promise<void> {
      await sendAuthorized("DELETE", `/api/matches/${matchId}/viewing`, getToken());
    },
    /** Marks a passed team field fail with the reason the referee gave. */
    async fieldFail(sessionId: number, teamId: number, reason: string): Promise<InspectionDetail> {
      return readJson<InspectionDetail>(
        await sendAuthorized("POST", `${paths.inspection(sessionId, teamId)}/field-fail`, getToken(), { reason })
      );
    },
    /** Returns a field-fail team to passed. */
    async clearFieldFail(sessionId: number, teamId: number): Promise<InspectionDetail> {
      return readJson<InspectionDetail>(await sendAuthorized("POST", `${paths.inspection(sessionId, teamId)}/clear-field-fail`, getToken()));
    },
  };
}
export type ScorerApi = ReturnType<typeof createScorerApi>;

/**
 * The shared scoring page's requests, made with the device's token. A refused
 * request throws the shared ApiError (status, detail and body, so the page can
 * read a 422's violations); one that never reached the server throws
 * Unreachable, which the page's queue retries.
 */
export function createScoringRequest(getToken: () => string): ScoringRequest {
  return async <T,>(path: string, options: ApiRequestOptions = {}): Promise<T> => {
    const headers: Record<string, string> = { Authorization: `Bearer ${getToken()}` };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(path, {
        method: options.method ?? "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch {
      throw new Unreachable();
    }
    if (!response.ok) {
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        // No readable body.
      }
      const detail = (body as { detail?: unknown } | null)?.detail;
      throw new ApiError(response.status, typeof detail === "string" ? detail : response.statusText, body);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  };
}

// One request function per token source, kept across screens: the shared
// scoring hooks key "an older page's changes are still going out" by it, so a
// match reopened on a fresh screen must get the same function.
const scoringRequests = new WeakMap<() => string, ScoringRequest>();

export function useScoringRequest(): ScoringRequest {
  const getToken = useContext(TokenContext);
  let request = scoringRequests.get(getToken);
  if (!request) {
    request = createScoringRequest(getToken);
    scoringRequests.set(getToken, request);
  }
  return request;
}

export function useScorerApi(): ScorerApi {
  const getToken = useContext(TokenContext);
  return useMemo(() => createScorerApi(getToken), [getToken]);
}
