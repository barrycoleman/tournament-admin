import { useCallback } from "react";
import { formatViolationTime } from "@tournament-admin/shared";
import { useTranslation } from "react-i18next";

/** The time format for history rows: the time alone for today, else the date too. */
export function useViolationTimeFormat(): (iso: string) => string {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useCallback((iso: string) => formatViolationTime(iso, new Date(), locale), [locale]);
}
