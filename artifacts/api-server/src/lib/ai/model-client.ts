// Lebt im gemeinsamen L.U.K.A.S.-Kern (lib/lukas-core); hier der Anschluss des
// persoenlichen Lukas.
import { setzeTagesbudgetHaken } from "../../../../../lib/lukas-core/src/haken";
export * from "../../../../../lib/lukas-core/src/modell/model-client";

/*
 * Dauerhaftes Tagesbudget in Postgres. Spaeter Import, mit Absicht: ein
 * statischer zoege ueber @workspace/db den Postgres-Treiber in jeden, der den
 * Modellclient benutzt, auch in Pruefungen ohne Datenbank. Er passiert einmal
 * beim ersten Modellaufruf; die Buchung selbst ist nebenlaeufig.
 */
setzeTagesbudgetHaken((b) => import("../tagesbudget").then(({ verbucheTag }) => verbucheTag(b)));
