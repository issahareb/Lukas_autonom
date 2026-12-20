// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { useEffect } from "react";
import { useSprachsitzung, type SprachStatus } from "@/hooks/use-sprachsitzung";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Mic, MicOff, Loader2, Volume2, Ear } from "lucide-react";

export function VoicePanel({ autoStart = false }: { autoStart?: boolean }) {
  const t = useT();
  const { status, zeilen, fehler, aktiv, starten, beenden } = useSprachsitzung();
  useEffect(() => { if (autoStart) void starten(); }, [autoStart, starten]);
  const verbindet = status === "verbindet";
  const laeuft = aktiv || verbindet;
  const statusLabel: Record<SprachStatus, string> = {
    aus: t("Voice chat off"), verbindet: t("Connecting…"), bereit: t("Connected. Start speaking."),
    spricht: t("Lukas is speaking…"), hoert: t("Lukas is listening…"), fehler: t("Error"),
  };
  return (
    <div className="voice-panel border-b border-border/60" data-testid="panel-voice">
      <div className="flex items-center gap-3 px-4 py-2.5">
        <Button size="sm" variant={laeuft ? "destructive" : "default"}
          onClick={laeuft ? beenden : starten} className="gap-2 shrink-0"
          data-testid={laeuft ? "button-voice-stop" : "button-voice-start"}>
          {verbindet ? <Loader2 className="w-4 h-4 animate-spin" /> : aktiv ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {verbindet ? t("Cancel") : aktiv ? t("End") : t("Speak")}
        </Button>
        <div className="flex items-center gap-2 text-xs text-muted-foreground min-w-0" role="status">
          {status === "spricht" && <Volume2 className="w-3.5 h-3.5 shrink-0 text-foreground animate-pulse" />}
          {status === "hoert" && <Ear className="w-3.5 h-3.5 shrink-0 text-foreground animate-pulse" />}
          <span className="truncate">{fehler ?? statusLabel[status]}</span>
        </div>
      </div>
      {(aktiv || zeilen.length > 0) && (
        <ScrollArea className="max-h-32 px-4 pb-2">
          <div className="space-y-1.5 text-xs">
            {zeilen.map((line, i) => (
              <div key={i} className={line.role === "user" ? "text-foreground" : "text-muted-foreground"}>
                <span className="opacity-60">{line.role === "user" ? t("YOU: ") : "LUKAS: "}</span>{line.text}
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
