# ChatGPT-Abo in der Lukas-Cloud aktivieren

**Standardmäßig aus.** Diese Anleitung ändert keine Einstellungen. Die SQL-Blöcke sind einzelne Betriebsschritte für `psql`. Jeden Schritt separat in der vorgesehenen Datenbank ausführen. Die Freigabe für einen Pilotbetrieb umfasst keine Freigabe für alle.

## Vor der Aktivierung

1. Nach Freigabe für den gemeinsamen Cloud-Betrieb die vereinbarte Kontoverknüpfung und das Modellprotokoll mit dem [vorbereiteten Adapter](PLAN-PROVIDER.md) abgleichen. Für das vorbereitete Responses-Format stellt das freigegebene Modul `approved-plan-grants.mjs` die beiden Methoden `inspect` und `dispatch` von `ApprovedGrantSource` bereit. Dieses Modul fehlt bis zur konkreten Freigabe. Die Integration muss jedes Lukas-Konto an sein eigenes Abo binden, Widerrufe berücksichtigen und ausschließlich darüber abrechnen. Keine iPhone-Tokens übertragen.
2. Für alle Cloud-Instanzen denselben stabilen `LUKAS_CLOUD_SECRET` verwenden (32 zufällige Bytes in Base64). Bestehenden Schlüssel beibehalten. Broker getrennt mit eigener Datenbank oder isoliertem Schema betreiben. Signaturschlüssel, HTTPS-Adresse, Client-ID und erlaubte Modelle gemäß Anbieterprotokoll hinterlegen.
3. Beide Dienste für Abo-Aufträge gesperrt lassen. Die lokale Vorprüfung im jeweiligen Dienst aus dem Projektstamm ausführen. Sie liest Einstellungen und überprüft beim Broker die Moduldatei. Sie lädt das Modul nicht, öffnet keine Datenbank und sendet keine Anfrage.

| Umgebung | Befehl |
| --- | --- |
| Lukas-Cloud | `node --import tsx services/cloud/src/plan-preflight.ts worker` |
| Isolierter Broker | `node --import tsx services/cloud/src/plan-preflight.ts broker` |

Beide Ausgaben müssen `configurationComplete: true` und denselben Wert für `pairing` zeigen. Die Kennung vergleicht Adresse, Client, Modellliste und öffentliche Schlüssel. Die Geheimnisse bleiben getrennt. Die Vorprüfung belegt weder eine Freigabe noch die Erreichbarkeit des Anbieters.

Nach Installation des Cloud-Schemas in der Zieldatenbank genau eine Zeile mit `false`, `false`, `0` und keine aktiven Aufträge erwarten.

```sql
SELECT current_database(), enabled, everyone, cardinality(pilot) AS pilot_count
FROM cloud.plan_rollout WHERE singleton;
SELECT state, count(*) FROM cloud.plan_runs
WHERE state IN ('queued','running','waiting') GROUP BY state;
```

Erst jetzt den Broker mit `LUKAS_BROKER_PLAN_ENABLED=on` und dann die Cloud mit `LUKAS_CLOUD_PLAN_ENABLED=on` starten. Bei weiterhin gesperrtem Datenbankschalter muss das angemeldete iPhone über `GET /api/cloud/plan-continuation` weiterhin `available: false` erhalten.

## Ein einzelnes Pilotkonto

Die bestätigte UUID des Lukas-Kontos eingeben. Nur bei genau einer aktualisierten Zeile fortfahren. Eine aktive Lukas-Sitzung, die gültige KI-Freigabe und die individuelle Anbieterberechtigung bleiben erforderlich.

```sql
\prompt 'Lukas-Konto-UUID für den Pilotbetrieb ' pilot_id
UPDATE cloud.plan_rollout AS p
SET enabled=true, everyone=false, pilot=ARRAY[a.id]
FROM cloud.accounts AS a
WHERE p.singleton AND NOT p.enabled AND NOT p.everyone AND cardinality(p.pilot)=0
  AND a.id=:'pilot_id'::uuid AND a.stopped_at IS NULL
  AND EXISTS (SELECT 1 FROM cloud.sessions s WHERE s.account_id=a.id AND s.expires_at>now())
RETURNING p.enabled, p.everyone, p.pilot;
```

Im freigegebenen Testbetrieb prüfen, dass nur das berechtigte Pilotkonto die Option sieht. Mit **ChatGPT-Abo** und ausdrücklicher Zustimmung für genau einen Auftrag sendet das iPhone `cloudConsent: true` an `POST /api/cloud/direct/:id/handoff`. Der lokale `/start` entfällt. Nach bestätigter Annahme App beenden und wieder öffnen. Im selben Chat muss genau eine Antwort erscheinen. Bei verlorener Bestätigung über `GET /api/cloud/plan-continuation/:id` nachsehen. Keine automatische Wiederholung und kein Wechsel auf Lukas-Kontingent oder API-Schlüssel.

Zusätzlich Abbruch, abgelehnte Werkzeugfreigabe, Kontowechsel, Widerruf, Neustart und einen Verbindungsabbruch während der Ausführung prüfen. Bei `uncertain` die Wirkung des letzten Schritts klären, bevor jemand einen neuen Auftrag erteilt. Abo-Verbrauch und gegebenenfalls separat bestätigte Werkzeugkosten getrennt abgleichen.

## Separat für alle berechtigten Konten freischalten

Erst nach erfolgreichem Pilotbetrieb und eigener Freigabe für alle die bisherige Pilot-UUID bestätigen. Die individuelle Anbieterprüfung und die Zustimmung je Auftrag bleiben aktiv.

```sql
\prompt 'Bisherige Pilot-UUID für die allgemeine Freischaltung ' pilot_id
UPDATE cloud.plan_rollout SET everyone=true, pilot='{}'
WHERE singleton AND enabled AND NOT everyone AND pilot=ARRAY[:'pilot_id'::uuid]
RETURNING enabled, everyone;
```

## Sofort abschalten

```sql
UPDATE cloud.plan_rollout SET enabled=false, everyone=false, pilot='{}'
WHERE singleton RETURNING enabled, everyone;
SELECT count(*) AS active FROM cloud.plan_runs WHERE state IN ('queued','running','waiting');
SELECT count(*) AS checkpoints FROM cloud.plan_work;
```

Beide Zähler müssen auf null fallen. Der Datenbanktrigger stoppt aktive Aufträge und löscht ihre verschlüsselten Zwischenstände. Eine spätere Freischaltung startet sie nicht erneut. Bereits übermittelte Aktionen können trotzdem wirksam sein. Für eine dauerhafte Abschaltung zusätzlich die Anbieterfreigabe sperren und `LUKAS_CLOUD_PLAN_ENABLED` sowie `LUKAS_BROKER_PLAN_ENABLED` beim nächsten Dienststart entfernen.
