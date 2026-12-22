import type { ReactNode } from "react";

/** A key-cap hint. Hidden from assistive tech by default so it never changes a button's accessible name; `readable` keeps it (the legend). */
export function Kbd({ children, readable = false }: { children: ReactNode; readable?: boolean }) {
  return (
    <kbd className="kbd" aria-hidden={readable ? undefined : true}>
      {children}
    </kbd>
  );
}
