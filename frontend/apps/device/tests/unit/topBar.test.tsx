import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src/i18nSetup";
import { TopBar } from "../../src/scorer/TopBar";

const device = { id: 1, name: "Tablet A", role: "scorer", status: "active" as const };
const height = () => document.documentElement.style.getPropertyValue("--scorer-topbar-height");

describe("TopBar height", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("publishes its measured height, updates it on resize and clears it on unmount", () => {
    let callback: (() => void) | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          callback = cb;
        }
        observe = observe;
        disconnect = disconnect;
        unobserve() {}
      }
    );
    let measured = 65;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ height: measured, width: 0, top: 0, left: 0, right: 0, bottom: measured, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
    );
    const { unmount, container } = render(<TopBar device={device} fieldLabel="Field 1" onChangeField={() => {}} unreachable={false} />);
    expect(observe).toHaveBeenCalledWith(container.querySelector(".scorer-topbar"));
    expect(height()).toBe("65px");

    // The offline banner makes the bar taller.
    measured = 117.4;
    act(() => callback?.());
    expect(height()).toBe("118px");

    unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(height()).toBe("");
  });

  it("sets nothing without ResizeObserver, leaving the CSS fallback", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<TopBar device={device} fieldLabel="Field 1" onChangeField={() => {}} unreachable />);
    expect(height()).toBe("");
  });
});
