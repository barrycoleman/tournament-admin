import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMirroredValue } from "../../src/useMirroredValue";

function setup(initialUrl = "") {
  const writeUrl = vi.fn();
  const hook = renderHook(({ url }) => useMirroredValue(url, writeUrl), {
    initialProps: { url: initialUrl },
  });
  return { hook, writeUrl };
}

describe("useMirroredValue", () => {
  it("starts from the URL", () => {
    const { hook } = setup("303");
    expect(hook.result.current[0]).toBe("303");
  });

  it("keeps the typed text while the URL lags behind, and writes every change", () => {
    const { hook, writeUrl } = setup();
    act(() => hook.result.current[1]("1"));
    act(() => hook.result.current[1]("12"));
    expect(hook.result.current[0]).toBe("12");
    expect(writeUrl.mock.calls).toEqual([["1"], ["12"]]);

    // The URL catches up one write at a time; the input never goes back.
    hook.rerender({ url: "1" });
    expect(hook.result.current[0]).toBe("12");
    hook.rerender({ url: "12" });
    expect(hook.result.current[0]).toBe("12");
  });

  it("keeps the typed text when the router skips straight to the latest write", () => {
    const { hook } = setup();
    act(() => hook.result.current[1]("1"));
    act(() => hook.result.current[1]("12"));
    hook.rerender({ url: "12" });
    expect(hook.result.current[0]).toBe("12");

    // A later link to "1" is followed, not mistaken for the skipped write.
    hook.rerender({ url: "1" });
    expect(hook.result.current[0]).toBe("1");
  });

  it("follows the URL when another screen changes it", () => {
    const { hook } = setup("101");
    hook.rerender({ url: "303" });
    expect(hook.result.current[0]).toBe("303");
  });

  it("follows the URL being cleared from elsewhere after typing", () => {
    const { hook } = setup();
    act(() => hook.result.current[1]("charlie"));
    hook.rerender({ url: "charlie" });
    hook.rerender({ url: "" });
    expect(hook.result.current[0]).toBe("");
  });
});
