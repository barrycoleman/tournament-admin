import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError } from "@tournament-admin/shared";
import { LoginRoute } from "../../src/routes/LoginRoute";
import "../../src/i18nSetup";

const login = vi.fn();

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, useAuth: () => ({ login }) };
});

function signIn() {
  render(
    <MemoryRouter initialEntries={["/login"]}>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
      </Routes>
    </MemoryRouter>
  );
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "guess" } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

beforeEach(() => {
  login.mockReset();
});

describe("signing in with a wrong password", () => {
  it("says the role or password is wrong", async () => {
    login.mockRejectedValue(new ApiError(401, "Invalid role or password"));
    signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid role or password.");
  });

  it("shows the wait after too many wrong tries", async () => {
    login.mockRejectedValue(new ApiError(429, "server words", { detail: "server words", retry_after: 30 }));
    signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Try again in 30 seconds.");
  });
});
