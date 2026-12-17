/*
 * Englische Texte. Schluessel = deutscher Originaltext (lib/i18n.tsx).
 * Fehlt ein Eintrag, erscheint der deutsche Text.
 */
export const EN: Record<string, string> = {
  // Allgemein
  "Gespeichert": "Saved",
  "Speichern": "Save",
  "Lädt …": "Loading …",
  "Abbrechen": "Cancel",
  "Weiter": "Continue",
  "Zurück": "Back",
  "Überspringen": "Skip",
  "Fertig": "Done",
  "Schließen": "Close",
  "Ja": "Yes",
  "Nein": "No",
  "Aus": "Off",
  "Fehler": "Error",
  "Speichern fehlgeschlagen": "Saving failed",

  // Betrieb: Premium & Herzschlag
  "Bei schweren Aufgaben auf Premium-Modelle wechseln": "Switch to premium models for hard tasks",
  "Scheitert das normale Modell mehrmals, bleibt eine Antwort unfertig oder dauert eine Aufgabe sehr lange, wechselt Lukas für den Rest dieser Aufgabe auf das stärkste Modell. Premium-Modelle kosten ein Vielfaches.":
    "If the regular model fails repeatedly, leaves an answer unfinished or a task drags on, Lukas switches to the strongest model for the rest of that task. Premium models cost several times as much.",
  "Würde wechseln auf: {modelle}": "Would switch to: {modelle}",
  "Noch kein Premium-Modell gefunden — die Modellliste wird beim nächsten Abruf geprüft.": "No premium model found yet — the model list is checked on the next refresh.",
  "Herzschlag": "Heartbeat",
  "Wie oft Lukas von sich aus nachsieht, ob es etwas zu tun gibt.": "How often Lukas checks on his own whether there is something to do.",
  "Festgelegt beim Hoster (LUKAS_AUTONOMY_INTERVAL_MIN). Entferne die Variable, um hier zu wählen.": "Set by your host (LUKAS_AUTONOMY_INTERVAL_MIN). Remove the variable to choose here.",
  "Herzschlag aus — Lukas arbeitet nur noch bei Daueraufträgen und wenn du schreibst.": "Heartbeat off — Lukas only works on scheduled tasks and when you write to him.",
  "Nächster Herzschlag: {zeit}": "Next heartbeat: {zeit}",
  "Auch ohne Anlass weiterarbeiten": "Keep working even when nothing happens",
  "Hat sich nichts bewegt, wartet Lukas höchstens so lange, bevor er trotzdem an seinen Zielen weiterarbeitet.": "If nothing has changed, Lukas waits at most this long before working on his goals anyway.",
  "Ruhetakt": "Idle cadence",
  "Bei jedem Herzschlag": "Every heartbeat",
  "Alle 12 h": "Every 12 h",
  "Täglich": "Daily",
  "Nur bei Anlass": "Only when something happens",
  "Festgelegt beim Hoster (LUKAS_AUTONOMY_MIN_PAUSE_MIN).": "Set by your host (LUKAS_AUTONOMY_MIN_PAUSE_MIN).",
  "Automatische Aufwachpunkte": "Automatic wake-ups",
  "Unabhängig vom Herzschlag wird Lukas früher aktiv, wenn:": "Regardless of the heartbeat, Lukas wakes up earlier when:",
  "du ihm antwortest oder eine Freigabe erteilst": "you reply to him or grant an approval",
  "sich ein Ziel ändert": "a goal changes",
  "mehrere verschiedene neue Fehler auftreten": "several different new errors occur",
  "ein Dauerauftrag fällig ist (z. B. „werktags um 8:30 Posteingang sichten“)": "a scheduled task is due (e.g. “check the inbox on weekdays at 8:30”)",
};
