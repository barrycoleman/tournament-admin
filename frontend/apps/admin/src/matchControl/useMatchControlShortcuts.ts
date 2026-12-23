import { useEffect, useRef } from "react";
import type { ScreenKey } from "@tournament-admin/shared";

/** A handler is undefined when its button is disabled, so its key does nothing. */
export type ShortcutHandlers = {
  space?: () => void;
  endEarly?: () => void;
  score?: () => void;
  changeNext?: () => void;
  violations?: () => void;
  screen?: (key: ScreenKey) => void;
  toggleLegend: () => void;
};

export const SCREEN_SHORTCUTS: Record<string, ScreenKey> = {
  "1": "match_intro",
  "2": "in_match",
  "3": "last_scored_match",
  "4": "teamwork_rankings",
};

const TYPING_TARGET = "input,select,textarea,[contenteditable]";
const OPEN_DIALOG = '[role="dialog"],[role="alertdialog"],dialog[open]';

/** One window keydown listener for Match Control's keys. Typing, dialogs and modifier combos are left alone. */
export function useMatchControlShortcuts(handlers: ShortcutHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    // A handled Space must not also "click" a focused button when the key comes back up.
    let swallowSpaceUp = false;

    function blocked(event: KeyboardEvent): boolean {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return true;
      const target = event.target;
      if (target instanceof Element && target.closest(TYPING_TARGET)) return true;
      return document.querySelector(OPEN_DIALOG) !== null;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (blocked(event)) return;
      const h = latest.current;
      let run: (() => void) | undefined;
      let handled = false;
      if (event.key === " ") {
        run = h.space;
        handled = run !== undefined;
        if (handled) swallowSpaceUp = true;
      } else if (event.key === "?") {
        run = h.toggleLegend;
        handled = true;
      } else if (Object.hasOwn(SCREEN_SHORTCUTS, event.key)) {
        const key = SCREEN_SHORTCUTS[event.key];
        if (h.screen) {
          run = () => h.screen?.(key);
          handled = true;
        }
      } else {
        const letter = event.key.toLowerCase();
        run =
          letter === "e"
            ? h.endEarly
            : letter === "s"
              ? h.score
              : letter === "n"
                ? h.changeNext
                : letter === "v"
                  ? h.violations
                  : undefined;
        handled = run !== undefined;
      }
      if (!handled) return;
      event.preventDefault();
      run?.();
    }

    function onKeyUp(event: KeyboardEvent) {
      if (event.key === " " && swallowSpaceUp) {
        swallowSpaceUp = false;
        event.preventDefault();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}
