import { beforeEach, describe, expect, it, vi } from "vitest";
import { storeTokens } from "../src/tokenStorage";
import { ApiError, apiRequest, retryAfterSeconds } from "../src/api-client";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("apiRequest", () => {
  it("returns the body as text when responseType is text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("a,b\n1,2\n", { status: 200, headers: { "Content-Type": "text/csv" } })
    );
    await expect(apiRequest<string>("/api/x.csv", { responseType: "text" })).resolves.toBe("a,b\n1,2\n");
  });

  it("attaches the stored bearer token and returns parsed JSON", async () => {
    storeTokens({ accessToken: "token-123", refreshToken: "r", expiresAt: 0 });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const result = await apiRequest<{ ok: boolean }>("/api/event");

    expect(result).toEqual({ ok: true });
    const [, init] = fetchSpy.mock.calls[0];
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer token-123"
    );
  });

  it("sends no Authorization header when no tokens are stored", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await apiRequest("/api/event");

    const [, init] = fetchSpy.mock.calls[0];
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("JSON-encodes a plain body and sets Content-Type", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await apiRequest("/api/event", { method: "POST", body: { name: "x" } });

    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.body).toBe(JSON.stringify({ name: "x" }));
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    );
  });

  it("passes a FormData body through untouched, without a Content-Type header", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 201 }));
    const form = new FormData();

    await apiRequest("/api/plugins/games", {
      method: "POST",
      body: form,
      isFormData: true,
    });

    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.body).toBe(form);
    expect(
      (init?.headers as Record<string, string>)["Content-Type"]
    ).toBeUndefined();
  });

  it("returns undefined for a 204 response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    const result = await apiRequest<undefined>("/api/auth/logout", { method: "POST" });
    expect(result).toBeUndefined();
  });

  it("throws ApiError with the response detail on a non-2xx response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "nope" }), { status: 409 })
    );

    await expect(apiRequest("/api/event")).rejects.toMatchObject(
      new ApiError(409, "nope")
    );
  });

  it("on a 401, refreshes once and retries, returning the retried result", async () => {
    storeTokens({ accessToken: "stale", refreshToken: "r", expiresAt: 0 });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "fresh",
            refresh_token: "fresh-r",
            expires_in: 1800,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const result = await apiRequest<{ ok: boolean }>("/api/event");

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const lastCallHeaders = fetchSpy.mock.calls[2][1]?.headers as Record<string, string>;
    expect(lastCallHeaders.Authorization).toBe("Bearer fresh");
  });

  it("throws ApiError(401, 'Session expired') when the refresh itself fails", async () => {
    storeTokens({ accessToken: "stale", refreshToken: "r", expiresAt: 0 });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    await expect(apiRequest("/api/event")).rejects.toMatchObject(
      new ApiError(401, "Session expired")
    );
  });

  it("keeps the parsed error body on ApiError", async () => {
    const body = { detail: "The scoresheet has errors.", violations: [{ field: "score", message: "Must be at most 999." }] };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status: 422 }));

    const error = await apiRequest("/api/sessions/1/skills/attempts").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(422);
    expect((error as ApiError).detail).toBe("The scoresheet has errors.");
    expect((error as ApiError).body).toEqual(body);
  });

  it("gives a null body when the error response isn't JSON", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("oops", { status: 500, statusText: "Server Error" }));

    const error = (await apiRequest("/api/event").catch((caught: unknown) => caught)) as ApiError;

    expect(error.detail).toBe("Server Error");
    expect(error.body).toBeNull();
  });
});

describe("retryAfterSeconds", () => {
  it("reads the wait from a 429", () => {
    expect(retryAfterSeconds(new ApiError(429, "x", { detail: "x", retry_after: 30 }))).toBe(30);
  });

  it("is null for anything else", () => {
    expect(retryAfterSeconds(new ApiError(401, "x", { detail: "x", retry_after: 30 }))).toBeNull();
    expect(retryAfterSeconds(new ApiError(429, "x"))).toBeNull();
    expect(retryAfterSeconds(new ApiError(429, "x", { retry_after: "soon" }))).toBeNull();
    expect(retryAfterSeconds(new Error("x"))).toBeNull();
  });
});
