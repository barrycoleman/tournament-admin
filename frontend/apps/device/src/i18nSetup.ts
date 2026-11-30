import { initI18n } from "@tournament-admin/shared";
import en from "./i18n/en/device.json";
import zh from "./i18n/zh/device.json";
import { storedLanguage } from "./language";

initI18n(
  {
    en: { translation: en },
    zh: { translation: zh },
  },
  { lng: storedLanguage() }
);
