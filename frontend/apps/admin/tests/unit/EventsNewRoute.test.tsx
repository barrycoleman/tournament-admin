import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ApiError, initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import zhAdmin from "../../src/i18n/zh/admin.json";
import { EventsNewRoute } from "../../src/routes/EventsNewRoute";

const login = vi.fn();

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn(), useAuth: () => ({ login }) };
});
import { apiRequest } from "@tournament-admin/shared";
const mock = vi.mocked(apiRequest);

function Where() {
  const { pathname } = useLocation();
  return <p>at {pathname}</p>;
}

function renderNew(lng: "en" | "zh" = "en") {
  const i18n = initI18n({ en: { translation: enAdmin }, zh: { translation: zhAdmin } });
  void i18n.changeLanguage(lng);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // A plain MemoryRouter: a data router's navigation builds a Request whose
  // AbortSignal jsdom's fetch polyfill rejects.
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/events/new"]}>
          <Routes>
            <Route path="/events/new" element={<EventsNewRoute />} />
            <Route path="/" element={<Where />} />
            <Route path="/login" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

function submit() {
  fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Spring Open" } });
  fireEvent.change(screen.getByLabelText(/Initial password/), { target: { value: "s3cret" } });
  fireEvent.click(screen.getByRole("button", { name: "Create event" }));
}

beforeEach(() => {
  mock.mockReset();
  login.mockReset();
});

describe("EventsNewRoute", () => {
  it("creates the event, signs in as admin with the same password and goes home", async () => {
    mock.mockResolvedValue({ id: 1, name: "Spring Open" } as never);
    login.mockResolvedValue(undefined);
    renderNew();
    submit();
    expect(await screen.findByText("at /")).toBeInTheDocument();
    expect(mock).toHaveBeenCalledWith("/api/event", { method: "POST", body: { name: "Spring Open", password: "s3cret" } });
    expect(login).toHaveBeenCalledWith("admin", "s3cret");
  });

  it("falls back to the login page when the automatic sign-in fails", async () => {
    mock.mockResolvedValue({ id: 1, name: "Spring Open" } as never);
    login.mockRejectedValue(new ApiError(401, "Invalid credentials"));
    renderNew();
    submit();
    expect(await screen.findByText("at /login")).toBeInTheDocument();
  });

  it("stays on the form with the error when creating the event fails", async () => {
    mock.mockRejectedValue(new ApiError(409, "An event already exists."));
    renderNew();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("An event already exists.");
    expect(login).not.toHaveBeenCalled();
  });

  describe("copying from a previous event", () => {
    const sources = [
      { id: "aaaa111122223333", filename: "fall.db", event_name: "Fall Open", start_date: "2026-11-07", modified_at: "2026-11-08T00:00:00Z" },
      { id: "bbbb111122223333", filename: "old.db", event_name: "Undated", start_date: null, modified_at: "2026-10-08T00:00:00Z" },
    ];

    function serve(postResult: () => Promise<unknown> = () => Promise.resolve({ id: 1, name: "Spring Open" })) {
      mock.mockImplementation(((path: string) =>
        path === "/api/event/copy-sources" ? Promise.resolve(sources) : postResult()) as never);
      login.mockResolvedValue(undefined);
    }

    async function choose(label: string) {
      await screen.findByRole("option", { name: label });
      fireEvent.change(screen.getByLabelText("Copy setup from"), {
        target: { value: sources.find((source) => label.endsWith(source.filename))!.id },
      });
    }

    const postBody = () => mock.mock.calls.find(([path]) => path === "/api/event")![1]!.body;

    it("no source: posts name and password only", async () => {
      serve();
      renderNew();
      await screen.findByRole("option", { name: "Nothing (blank event)" });
      submit();
      expect(await screen.findByText("at /")).toBeInTheDocument();
      expect(mock).toHaveBeenCalledWith("/api/event", { method: "POST", body: { name: "Spring Open", password: "s3cret" } });
    });

    it("choosing a source shows start date, copy teams unchecked, copy devices checked", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      expect(screen.getByLabelText("New event starts on")).toHaveValue("");
      expect(screen.getByLabelText("Copy teams")).not.toBeChecked();
      expect(screen.getByLabelText("Copy paired devices")).toBeChecked();
      expect(screen.getByText(/Always copied: game, divisions/)).toBeInTheDocument();
      expect(screen.getByText("Team list only; no check-ins or results.")).toBeInTheDocument();
    });

    it("hides the start date when the source has none", async () => {
      serve();
      renderNew();
      await choose("Undated — old.db");
      expect(screen.queryByLabelText("New event starts on")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Admin password of that event")).toBeInTheDocument();
    });

    it("shows the day shift", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      expect(screen.getByText("Was 2026-11-07; every session date moves 119 days")).toBeInTheDocument();
    });

    it("says one day, not one days", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2026-11-08" } });
      expect(screen.getByText("Was 2026-11-07; every session date moves 1 day")).toBeInTheDocument();
    });

    it("says move back when the new date is earlier", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2026-11-04" } });
      expect(screen.getByText("Was 2026-11-07; every session date moves back 3 days")).toBeInTheDocument();
      expect(screen.queryByText(/-3/)).not.toBeInTheDocument();
    });

    it("never sends a stale typed date when the chosen source has no start date", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      await choose("Undated — old.db");
      fireEvent.change(screen.getByLabelText("Admin password of that event"), { target: { value: "oldpw" } });
      submit();
      expect(await screen.findByText("at /")).toBeInTheDocument();
      expect((postBody() as { copy_from: { start_date: unknown } }).copy_from.start_date).toBeNull();
    });

    it("posts copy_from with the chosen options and sends the previous event's admin password", async () => {
      serve();
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("Admin password of that event"), { target: { value: "old-pw" } });
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      fireEvent.click(screen.getByLabelText("Copy teams"));
      fireEvent.click(screen.getByLabelText("Copy paired devices"));
      submit();
      expect(await screen.findByText("at /")).toBeInTheDocument();
      expect(postBody()).toEqual({
        name: "Spring Open",
        password: "s3cret",
        copy_from: {
          source_id: "aaaa111122223333",
          admin_password: "old-pw",
          start_date: "2027-03-06",
          copy_teams: true,
          copy_devices: false,
        },
      });
    });

    it("wrong previous password shows the server message and keeps the form filled", async () => {
      serve(() => Promise.reject(new ApiError(403, "That isn't the admin password for the event you're copying from.")));
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("Admin password of that event"), { target: { value: "nope" } });
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      submit();
      expect(await screen.findByRole("alert")).toHaveTextContent("That isn't the admin password for the event you're copying from.");
      expect(screen.getByLabelText("Admin password of that event")).toHaveValue("nope");
      expect(screen.getByLabelText("New event starts on")).toHaveValue("2027-03-06");
      expect(login).not.toHaveBeenCalled();
    });

    it("shows the wait after too many wrong passwords, in the app's words", async () => {
      serve(() => Promise.reject(new ApiError(429, "server words", { detail: "server words", retry_after: 30 })));
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("Admin password of that event"), { target: { value: "nope" } });
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      submit();
      expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Try again in 30 seconds.");
    });

    it("shows the localized slow-down message", async () => {
      serve(() => Promise.reject(new ApiError(429, "server words", { detail: "server words", retry_after: 30 })));
      renderNew("zh");
      await screen.findByRole("option", { name: "Fall Open — fall.db" });
      const byId = (id: string) => document.getElementById(id)!;
      fireEvent.change(byId("event-copy-from"), { target: { value: sources[0].id } });
      fireEvent.change(byId("event-name"), { target: { value: "Spring Open" } });
      fireEvent.change(byId("event-password"), { target: { value: "s3cret" } });
      fireEvent.change(byId("event-copy-password"), { target: { value: "nope" } });
      fireEvent.change(byId("event-start-date"), { target: { value: "2027-03-06" } });
      fireEvent.submit(byId("event-name").closest("form")!);
      expect(await screen.findByRole("alert")).toHaveTextContent("尝试次数过多。请在 30 秒后再试。");
    });

    it("server error is shown", async () => {
      serve(() => Promise.reject(new ApiError(404, "That file isn't available to copy from.")));
      renderNew();
      await choose("Fall Open — fall.db");
      fireEvent.change(screen.getByLabelText("Admin password of that event"), { target: { value: "x" } });
      fireEvent.change(screen.getByLabelText("New event starts on"), { target: { value: "2027-03-06" } });
      submit();
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That file isn't available to copy from."));
    });
  });
});
