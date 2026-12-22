import type { ReactNode } from "react";

/** A key-cap hint. Hidden from assistive tech so it never changes a button's accessible name. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="kbd" aria-hidden="true">
      {children}
    </kbd>
  );
}
