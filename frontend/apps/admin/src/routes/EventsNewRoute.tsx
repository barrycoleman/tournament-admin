import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiRequest, ApiError, retryAfterSeconds, useAuth } from "@tournament-admin/shared";
import { clearExplicitLogout } from "../routeGuards";
import type { EventRead } from "../types";

interface CopySource {
  id: string;
  filename: string;
  event_name: string | null;
  start_date: string | null;
  modified_at: string;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function EventsNewRoute() {
  const { t } = useTranslation();

  function errorMessage(error: unknown): string {
    const seconds = retryAfterSeconds(error);
    if (seconds !== null) return t("errors.tooManyTries", { seconds });
    return error instanceof ApiError ? error.detail : t("errors.generic");
  }
  const navigate = useNavigate();
  const { login } = useAuth();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [sourcePassword, setSourcePassword] = useState("");
  const [startDate, setStartDate] = useState("");
  const [copyTeams, setCopyTeams] = useState(false);
  const [copyDevices, setCopyDevices] = useState(true);

  const sourcesQuery = useQuery({
    queryKey: ["event", "copy-sources"],
    queryFn: () => apiRequest<CopySource[]>("/api/event/copy-sources"),
    retry: false,
  });
  const sources = Array.isArray(sourcesQuery.data) ? sourcesQuery.data : [];
  const source = sources.find((candidate) => candidate.id === sourceId);
  const needsDate = source?.start_date != null;

  const mutation = useMutation({
    // Sign straight in as admin with the password just chosen; if that fails,
    // the event still exists and the login page takes over as before.
    mutationFn: async () => {
      await apiRequest<EventRead>("/api/event", {
        method: "POST",
        body: source
          ? {
              name,
              password,
              copy_from: {
                source_id: source.id,
                admin_password: sourcePassword,
                start_date: needsDate ? startDate || null : null,
                copy_teams: copyTeams,
                copy_devices: copyDevices,
              },
            }
          : { name, password },
      });
      try {
        await login("admin", password);
        return true;
      } catch {
        return false;
      }
    },
    onSuccess: (signedIn) => {
      if (signedIn) clearExplicitLogout();
      navigate(signedIn ? "/" : "/login", { replace: true });
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    mutation.mutate();
  }

  return (
    <main className="auth-screen">
      <div className="auth-card">
        <h1>{t("eventsNew.heading")}</h1>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label className="field__label" htmlFor="event-name">
              {t("eventsNew.nameLabel")}
            </label>
            <input
              className="input"
              id="event-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="event-password">
              {t("eventsNew.passwordLabel")}
            </label>
            <input
              className="input"
              id="event-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby={mutation.isError ? "event-create-error" : undefined}
            />
          </div>
          {sources.length > 0 && (
            <div className="field">
              <label className="field__label" htmlFor="event-copy-from">
                {t("eventsNew.copyFromLabel")}
              </label>
              <select
                className="input"
                id="event-copy-from"
                value={sourceId}
                onChange={(event) => setSourceId(event.target.value)}
              >
                <option value="">{t("eventsNew.copyFromNothing")}</option>
                {sources.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {`${candidate.event_name ?? t("eventsNew.copyFromUnnamed")} — ${candidate.filename}`}
                  </option>
                ))}
              </select>
            </div>
          )}
          {source && (
            <>
              <div className="field">
                <label className="field__label" htmlFor="event-copy-password">
                  {t("eventsNew.copyPasswordLabel")}
                </label>
                <input
                  className="input"
                  id="event-copy-password"
                  type="password"
                  required
                  value={sourcePassword}
                  onChange={(event) => setSourcePassword(event.target.value)}
                  aria-describedby="event-copy-password-hint"
                />
                <p className="field__hint" id="event-copy-password-hint">
                  {t("eventsNew.copyPasswordHint")}
                </p>
              </div>
              {needsDate && (
                <div className="field">
                  <label className="field__label" htmlFor="event-start-date">
                    {t("eventsNew.startDateLabel")}
                  </label>
                  <input
                    className="input"
                    id="event-start-date"
                    type="date"
                    required
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                  {startDate && (
                    <p className="field__hint">
                      {t(daysBetween(source.start_date!, startDate) < 0 ? "eventsNew.dayShiftBack" : "eventsNew.dayShift", {
                        from: source.start_date,
                        count: Math.abs(daysBetween(source.start_date!, startDate)),
                      })}
                    </p>
                  )}
                </div>
              )}
              <p className="field__hint">{t("eventsNew.alwaysCopied")}</p>
              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    checked={copyTeams}
                    onChange={(event) => setCopyTeams(event.target.checked)}
                  />{" "}
                  {t("eventsNew.copyTeams")}
                </label>
                <p className="field__hint">{t("eventsNew.copyTeamsHint")}</p>
              </div>
              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    checked={copyDevices}
                    onChange={(event) => setCopyDevices(event.target.checked)}
                  />{" "}
                  {t("eventsNew.copyDevices")}
                </label>
                <p className="field__hint">{t("eventsNew.copyDevicesHint")}</p>
              </div>
            </>
          )}
          {mutation.isError && (
            <p className="alert alert-danger" id="event-create-error" role="alert">
              {errorMessage(mutation.error)}
            </p>
          )}
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={mutation.isPending}>
              {t("eventsNew.submit")}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
