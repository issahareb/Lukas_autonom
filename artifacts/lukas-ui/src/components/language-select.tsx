// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { useSprache as useLanguage } from "@/lib/i18n";

export function LanguageSelect() {
  const { t, wahl: choice, setzeWahl: setPreference } = useLanguage();
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
      {t("Language")}
      <select
        className="min-h-11 rounded-xl border border-input bg-background px-3 text-base"
        value={choice}
        onChange={event => {
          const value = event.currentTarget.value;
          if (value === "auto" || value === "de" || value === "en") setPreference(value);
        }}
      >
        <option value="auto">{t("System language")}</option>
        <option lang="de" value="de">Deutsch</option>
        <option lang="en" value="en">English</option>
      </select>
    </label>
  );
}
