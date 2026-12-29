# Security Policy · Sicherheitsrichtlinie

*English below · Deutsch weiter unten*

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: **Security → Report a vulnerability** on this
repository (private vulnerability reporting). Include:

- what is affected (route, tool, channel such as phone or website chat),
- how to reproduce it, ideally with a minimal request or conversation,
- what an attacker gains (data, an action with external effect, cost).

You will get an acknowledgement within 7 days. Fixes for issues that allow
actions with external effect (calls, messages, payments, shell) or access to
stored credentials are prioritised over everything else.

## Scope

In scope: the code in this repository — API server, dashboard, enterprise
service, browser service, phone and sales channels, policy and approval logic.

Out of scope: your own deployment's configuration (weak `LUKAS_API_KEY`,
leaked provider keys, an open database port), third-party providers (OpenAI,
Telnyx, Twilio, Railway …) and social engineering of an operator.

## What is already designed in

The security model — trust boundaries, risk tiers R0–R3, fail-closed defaults,
untrusted-content tainting, emergency stop, action ledger — is documented in
[docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) (German). Known residual
risks are tracked but deliberately not published as a how-to.

Read the [OWASP risk review, test instructions and installed npm inventory scope](docs/engineering/SECURITY-REVIEW.md).

## Supported versions

Fixes land on `main` and reach installations with the next
[published version](https://github.com/issahareb/Lukas_autonom/releases). Older
versions do not receive separate fixes.

---

## Eine Schwachstelle melden

Bitte **kein öffentliches Issue** für Sicherheitsprobleme.

Melde sie vertraulich über GitHub: **Security → Report a vulnerability** in
diesem Repository (private Schwachstellenmeldung). Hilfreich sind:

- was betroffen ist (Route, Werkzeug, Kanal wie Telefon oder Website-Chat),
- wie es sich nachstellen lässt, am besten mit einer minimalen Anfrage oder einem Gesprächsverlauf,
- was ein Angreifer gewinnt (Daten, eine Aktion mit Außenwirkung, Kosten).

Eine Eingangsbestätigung kommt innerhalb von 7 Tagen. Lücken, die Aktionen mit
Außenwirkung (Anrufe, Nachrichten, Zahlungen, Shell) oder Zugriff auf
hinterlegte Zugangsdaten erlauben, werden vor allem anderen behoben.

## Umfang

Dazu gehört der Code in diesem Repository: API-Server, Dashboard,
Enterprise-Dienst, Browser-Dienst, Telefon- und Vertriebskanäle, Policy und
Freigaben.

Nicht dazu gehören die Konfiguration der eigenen Installation (schwacher
`LUKAS_API_KEY`, geleakte Anbieter-Schlüssel, offener Datenbank-Port), fremde
Anbieter (OpenAI, Telnyx, Twilio, Railway …) und Social Engineering gegen einen
Betreiber.

## Was schon eingebaut ist

Das Sicherheitsmodell — Vertrauensgrenzen, Risikostufen R0–R3, Fail-closed,
Markierung fremder Inhalte, Not-Stopp, Aktionsbuch — steht in
[docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md). Bekannte Restrisiken
werden verfolgt, aber bewusst nicht als Anleitung veröffentlicht.

Die [OWASP-Selbstprüfung](docs/engineering/SECURITY-REVIEW.md) erläutert die Tests, die Abhängigkeitsliste und die Grenzen der Prüfung.

## Unterstützte Versionen

Korrekturen kommen in `main` und erreichen Installationen mit der nächsten
[veröffentlichten Version](https://github.com/issahareb/Lukas_autonom/releases).
Ältere Versionen erhalten keine eigenen Korrekturen.
