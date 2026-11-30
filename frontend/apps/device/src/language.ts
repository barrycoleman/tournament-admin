import i18n from "i18next";

/** The device's chosen language, kept in this browser so a reload keeps it. */
const STORAGE_KEY = "device.language";
export const LANGUAGES = ["en", "zh"] as const;
export type Language = (typeof LANGUAGES)[number];

/** The stored choice, or undefined when there is none (or storage refuses). */
export function storedLanguage(): Language | undefined {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return LANGUAGES.find((lng) => lng === value);
  } catch {
    return undefined;
  }
}

/** Switches the language and remembers it; a refused write only loses the
 * choice at the next reload. */
export async function chooseLanguage(lng: Language): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, lng);
  } catch {
    // Kept for this page's life only.
  }
  await i18n.changeLanguage(lng);
}

/** Applies the stored choice, as the app does at start-up. */
export async function applyStoredLanguage(): Promise<void> {
  const lng = storedLanguage();
  if (lng && i18n.language !== lng) await i18n.changeLanguage(lng);
}
