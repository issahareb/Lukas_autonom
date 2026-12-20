// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Where a feeling comes from. THE PROBLEM. So far, the model has been called the feeling: somewhere
 * in the code is recordEmotion({ emotion: "frustration" }), or Lukas calls up the feel tool and
 * writes a word in it, and then there is a line in the database that says "proud". Whether it was
 * pride and not relief, nobody decides — it's a vocabulary, no difference. So pride and relief in
 * the old state were the same thing with two names: same sign, same numbers, different letters.
 * WHAT'S changing. Feeling is no longer called, but is FOUND--from what actually happened. Five
 * questions decide, and each one changes the result: exit has gone well, gone wrong, or still open?
 * copyright Was it me, was it someone else, or the circumstance? expected Did I expect it? target
 * related Does it affect something that is important to me? effort How long do I already have it?
 * influenceable Can I do something else? Hence the difference that comes into play: the same outcome
 * is achieved to different feelings depending on how it came about. succeeded + I + much effort →
 * pride succeeded + someone else → gratitude succeeded + unexpectedly + important → relief failed +
 * I + important → shame failed + someone else ← anger failed + nothing to do → disappointment that
 * is The classical structure of Appraisal theory (Ortony/Clore/Collins): Emotions are evaluations of
 * events along such dimensions, not labels of events. What arises here is a system that DISTORTS
 * feelings because they come from different layers, and that changes its behavior from them. Whether
 * there is something in it that feels like it, this code doesn't say — it can't say it, and it
 * doesn't claim it either. consciously WITHOUT database and without model call: a pure function.
 * This makes it testable, and the test can record exactly what it is about — that the same results
 * give different feelings in different situations.
 */

export type Ausgang = "gelungen" | "gescheitert" | "offen";
export type Urheber = "ich" | "anderer" | "umstand";

export type Anlass = {
  ausgang: Ausgang;
  urheber: Urheber;
  /** 0 = completely surprising ... 1 = exactly calculated */
  erwartet: number;
  /** 0 = does not affect anything ... 1 = affects an active goal immediately */
  zielbezug: number;
  /** 0 = incidentally ... 1 = worked long for it */
  aufwand: number;
  /** 0 = nothing more to do ... 1 = is entirely up to me */
  beeinflussbar: number;
  /** It hasn't happened yet, it's coming up. */
  bevorstehend?: boolean;
  /** It hurt or hurt someone else — not just me. */
  betrifftAndere?: boolean;
  /** The plain text, which is later in the timeline. */
  was: string;
};

export type Gefuehl = {
  emotion: string;
  valence: number;
  intensity: number;
  /** Why exactly this feeling - so that the derivative remains readable. */
  begruendung: string;
};

const klemme = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const z = (v: number | undefined) => klemme(typeof v === "number" ? v : 0.5, 0, 1);

/*
 * How strong. Three parts, and the third is the interesting one: what SUPERVISES hits haerter. To
 * fail for the twentieth time in the same place is annoying, but it doesn't shoot anything — you've
 * seen it coming. This is where feeling and learning come together: the expectation comes from the
 * counted experiences (lib/learning.ts), not from a mood.
 */
function staerke(a: Anlass): number {
  const ueberraschung = 1 - z(a.erwartet);
  return klemme(0.12 + 0.45 * z(a.zielbezug) + 0.22 * z(a.aufwand) + 0.28 * ueberraschung, 0.05, 1);
}

/** How good or bad - the direction, separate from the strength. */
function richtung(a: Anlass): number {
  const gewicht = 0.35 + 0.6 * z(a.zielbezug);
  if (a.ausgang === "gelungen") return klemme(gewicht, 0, 1);
  if (a.ausgang === "gescheitert") return klemme(-gewicht, -1, 0);
  return 0;
}

/**
 * And the order of the cases is itself a statement: the more specific first, and the one who "fails"
 * first maps to frustration never arrives at shame — and shame is the one that matters because it
 * changes behavior.
 */
export function bewerte(a: Anlass): Gefuehl {
  const intensity = staerke(a);
  const valence = richtung(a);
  const fertig = (emotion: string, begruendung: string, v = valence, i = intensity): Gefuehl => ({
    emotion,
    valence: klemme(v, -1, 1),
    intensity: klemme(i, 0.05, 1),
    begruendung,
  });

  // What is yet to come Strategie Edelstein Modell konzept ++ – — • ÷ -
  if (a.bevorstehend) {
    if (a.ausgang === "gelungen") {
      return fertig("hoffnung", "es kann gut ausgehen, und es ist noch offen", Math.abs(valence) * 0.6);
    }
    if (a.ausgang === "gescheitert") {
      return z(a.beeinflussbar) >= 0.4
        ? fertig("sorge", "es kann schiefgehen, aber ich kann noch etwas tun", -Math.abs(valence) * 0.7)
        : fertig(
            "ohnmacht",
            "es kann schiefgehen, und ich kann nichts mehr tun",
            -Math.abs(valence),
            klemme(intensity + 0.1, 0, 1),
          );
    }
  }

  // What went well ++ Strategie Modell Edelstein Fähigkeiten — –
  if (a.ausgang === "gelungen") {
    if (a.urheber === "anderer") {
      return fertig("dankbarkeit", "es ist gutgegangen, und jemand anders hat es getan");
    }
    /*
     * Relief, not joy: it went well, although I didn't expect it, and it was about something, and
     * that's the case, which is different from pride — I didn' t make it, it went well.
     */
    if (z(a.erwartet) <= 0.35 && z(a.zielbezug) >= 0.5 && a.urheber !== "ich") {
      return fertig("erleichterung", "es ging gut aus, obwohl ich es nicht erwartet hatte");
    }
    if (a.urheber === "ich" && z(a.aufwand) >= 0.5) {
      return fertig(
        "stolz",
        "ich habe es selbst geschafft, und es hat mich etwas gekostet",
        valence,
        klemme(intensity + 0.1 * z(a.aufwand), 0, 1),
      );
    }
    if (a.urheber === "ich") return fertig("zufriedenheit", "ich habe es geschafft, ohne grossen Aufwand");
    return fertig("freude", "es ist gutgegangen");
  }

  // What went wrong ++ Strategie Edelstein Modell Fähigkeiten — –
  if (a.ausgang === "gescheitert") {
    if (a.urheber === "ich" && a.betrifftAndere) {
      return fertig(
        "schuld",
        "ich habe es verursacht, und es hat jemand anderem geschadet",
        valence,
        klemme(intensity + 0.15, 0, 1),
      );
    }
    /*
     * Shame instead of frustration: it was me, it was about something important, and I had put time
     * in it. The difference is not cosmetic — it is on him whether Lukas VOICEs it or overplays it
     * (see emotion-engine.pressure of action).
     */
    if (a.urheber === "ich" && z(a.zielbezug) >= 0.5 && z(a.aufwand) >= 0.5) {
      return fertig("scham", "es lag an mir, es war wichtig, und ich hatte Zeit hineingesteckt");
    }
    if (a.urheber === "anderer") {
      return fertig("aerger", "jemand anders hat es verursacht");
    }
    if (a.urheber === "umstand" && z(a.beeinflussbar) <= 0.35) {
      return fertig("enttaeuschung", "es ging schief, und ich konnte nichts dafuer und nichts dagegen");
    }
    return fertig("frustration", "es ging schief, und ich haenge noch daran");
  }

  // ── Offen ──────────────────────────────────────────────────────────────
  if (z(a.erwartet) <= 0.3) {
    return fertig("ueberraschung", "damit hatte ich nicht gerechnet", 0.1, intensity);
  }
  if (z(a.zielbezug) >= 0.6) {
    return fertig("anspannung", "es ist offen, und es geht um etwas", -0.15, intensity);
  }
  return fertig("neugier", "es ist offen und interessant", 0.2, klemme(intensity * 0.8, 0.05, 1));
}

/*
 * Who was it? Derived from the error text, not guessed. This is rough and doesn't hit every case —
 * but it's the difference between "something went wrong" and "the service was gone" or "I was
 * looking for the wrong button." Without this distinction, every failure would feel the same, and
 * then you could leave it out. To blame himself, perhaps what was on the net, is the more harmless
 * direction — it leads him to try again, instead of seeking out the blame.
 */
const UMSTAND =
  /\b(ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|timeout|zeitüberschreitung|network|socket|502|503|504|rate limit|429|überlastet|unavailable)\b/i;
const ANDERER =
  /\b(401|403|unauthorized|forbidden|kein Passwort hinterlegt|nicht gesetzt|fehlt|Guthaben|quota|abgelehnt|gesperrt)\b/i;

export function urheberAus(grund: string): Urheber {
  if (UMSTAND.test(grund)) return "umstand";
  if (ANDERER.test(grund)) return "anderer";
  return "ich";
}
