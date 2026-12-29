# L.U.K.A.S. Core · portable 0.1.0

**Deutsch** · Für Teams, die Agentenlogik in eigene Anwendungen einbauen.
Das Paket enthält unter anderem die Agentenschleife, die Auswahl von Erinnerungen,
Lernregeln, Dateiprüfung und Modellrouting. Es liefert weder einen laufenden
Assistenten noch einen Modellzugang. Die Anwendung stellt Ausführung, Speicher,
Berechtigungen und Kostenkontrolle selbst bereit. Die Datenbankmodule und der
Modellclient der vollständigen App sind nicht enthalten.

**English** · For teams embedding agent logic in their own applications.
Includes loop control, memory ranking, skill learning rules, file checks and
model routing. Supply your own executor, storage, permissions, spending controls
and model provider. The full assistant, application database adapters and
its model client are outside this package.

## Node.js 22.12+ · ESM

```sh
npm install --ignore-scripts https://github.com/issahareb/Lukas_autonom/archive/refs/tags/core-v0.1.0.tar.gz
```

```js
import { rrf } from "lukas-core-portable/agent/rrf";
const scores = rrf([["A", "B"], ["B", "C"]]);
console.log([...scores].sort((a,b) => b[1] - a[1])[0][0]); // B
```

All entry points are listed in package.json under exports. Import individual modules by their subpaths.
[Source revision](https://github.com/issahareb/Lukas_autonom/tree/de60dd036b7232464d42aa7b6537f5dd40fb3c50/lib/lukas-core)
The build normalizes relative import paths in the included TypeScript sources
for Node ESM and emits JavaScript and type declarations in dist.

## Lizenz · License

[Apache-2.0](LICENSE) · [NOTICE](NOTICE). Bei Weitergabe Lizenz und relevante
Hinweise beilegen und Änderungen an Dateien kennzeichnen. Abhängigkeiten
behalten ihre eigenen Lizenzen. Bei gebündelter Auslieferung separat prüfen,
insbesondere ical.js unter MPL-2.0.

When redistributing, include the license, retain applicable notices and mark
modified files. Dependencies keep their own terms. Review them separately when
bundling, including ical.js under MPL-2.0.
