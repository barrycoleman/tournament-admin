import { useEffect, useRef, useState } from "react";

/**
 * A text value typed by the user and mirrored into the URL.
 *
 * The input reads local state, never the URL: under the data router a
 * search-param change only shows up in the location after the root loader
 * re-runs (network fetches), so binding the input to the URL would put older
 * text back mid-typing. The URL is followed only when it changes to a value
 * this hook did not write itself (another screen linked here).
 */
export function useMirroredValue(
  urlValue: string,
  writeUrl: (value: string) => void
): [string, (value: string) => void] {
  const [value, setValue] = useState(urlValue);
  // Values written to the URL that it hasn't shown yet, oldest first.
  const pendingWrites = useRef<string[]>([]);

  useEffect(() => {
    const index = pendingWrites.current.indexOf(urlValue);
    if (index !== -1) {
      // The URL caught up to one of our writes; the router may skip older ones.
      pendingWrites.current = pendingWrites.current.slice(index + 1);
      return;
    }
    pendingWrites.current = [];
    setValue(urlValue);
  }, [urlValue]);

  const change = (next: string) => {
    setValue(next);
    pendingWrites.current.push(next);
    writeUrl(next);
  };

  return [value, change];
}
