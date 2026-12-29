// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { agentMemoryRelevanceMessages as localizedCopy } from "../locales/de.js";
import { hasWorkReference, workReferences } from "./work-references.js";
// Generic instructions are not search terms. Personal names remain useful
// for personal questions; named-project queries enforce an identity check.
const STOP = new Set(localizedCopy.splitStopButAllWellOutRequest.split(/\s+/));
// Limit English filler too. Keep names and terms such as "May" or "Will":
// either could identify a customer or a month.
const EN_FILLER = new Set("the and that this these those from for with what which when where who how does please tell about into have has are you your our was were would could can did any give find show".split(" "));
export function queryWords(query) {
    return queryTerms(query, workReferences(query));
}
function queryTerms(query, refs) {
    const ids = refs.map(ref => ref.number);
    return [...new Set([...ids, ...query.normalize("NFC").toLocaleLowerCase("de").split(/[^\p{L}\p{N}]+/u)
                .filter(w => w.length > 2 && !STOP.has(w) && !EN_FILLER.has(w))])].slice(0, 24);
}
/*
 * They count half and never suffice for a hit alone: "What does a flight to Tokyo cost?" must not
 * provide the price list for landing pages, just because it says "costs".
 */
const GENERIC = new Set(localizedCopy.splitGenericUntilWhenMustMustMust.split(/\s+/));
// German stemming removes common suffixes and preserves umlauts.
const ENDINGS = ["ierten", "innen", "ungen", "ierte", "iert", "heit", "keit", "ung", "in", "en", "er", "es", "em", "e", "n", "s", "t"];
export function stem(word) {
    // A single final letter will only disappear from a trunk of 5 characters: otherwise "Operators
    // Dog" will become "Operator" and any memory about Operator will fit.
    for (const e of ENDINGS)
        if (word.length - e.length >= (e.length === 1 ? 5 : 4) && word.endsWith(e))
            return word.slice(0, -e.length);
    return word;
}
/** 1 = same word or same basic form, 0.8 = part of a compound word, 0 = nothing. */
function wordHits(w, tokens, forms) {
    if (tokens.has(w))
        return 1;
    const g = stem(w);
    if (forms.has(g))
        return 1;
    for (const t of tokens) {
        if (t.length < 4)
            continue;
        // Main competitor includes competiter; quarterly target includes quarter.
        if ((w.length >= 5 && t.includes(w)) || (g.length >= 5 && t.includes(g)))
            return 0.8;
        const tg = stem(t);
        if (tg.length >= 5 && w.includes(tg))
            return 0.8;
    }
    return 0;
}
const splitValue = (text) => {
    const tokens = new Set(text.normalize("NFC").toLocaleLowerCase("de").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
    return { tokens, forms: new Set([...tokens].map(stem)) };
};
/*
 * Rarity (like IDF at BM25). Without her, Anna counts as much as Mentor in When does Anna meet her
 * mentor? But after a year, Anna is in a hundred notes and Mentor is in one; the note about the
 * mentor went down in the everyday noise. The weights are calculated per question from the
 * candidates that the search loaded anyway — no index, no global state.
 */
export function rarity(query, texts) {
    return rarityOf(queryWords(query), texts);
}
function rarityOf(words, texts) {
    const df = new Map(words.map(w => [w, 0]));
    for (const text of texts) {
        const { tokens, forms } = splitValue(text);
        for (const w of words)
            if (wordHits(w, tokens, forms) > 0)
                df.set(w, df.get(w) + 1);
    }
    const n = texts.length;
    // A word that is not in any candidate does not distinguish anything: neutral (1). with maximum
    // weight it only inflated the denominator and imprinted on a few notes a real hit under the
    // threshold.
    return (w) => (df.get(w) ? Math.log((n + 1) / (df.get(w) + 1)) + 1 : 1);
}
/** Parse one already-authorised question for the lifetime of this search.
 * Neither evidence nor permissions are kept here or shared with a later search.
 * The caller still revalidates the visibility of every selected source. */
export function prepareMemoryQuery(query, projectsInText = () => []) {
    const refs = workReferences(query);
    const words = Object.freeze(queryTerms(query, refs));
    const content = words.filter(w => !GENERIC.has(w));
    const keywords = query.trim().split(/\s+/u).length === content.length;
    const owner = /\b(\p{Lu}\p{L}+)[’'](?:s)?\s/iu.exec(query)?.[1]?.toLocaleLowerCase("de");
    const projects = projectsInText(query);
    const projectIds = new Set(projects.map(p => p.id));
    const identityWords = new Set(projects.flatMap(p => queryWords(p.titel + " " + p.aliases.join(" "))));
    const aliases = Object.freeze(projects.flatMap(p => p.aliases));
    function scoreCandidate(text, weight) {
        const { tokens, forms } = splitValue(text);
        const hits = new Map(words.map(w => [w, wordHits(w, tokens, forms)]));
        const weightValue = (w) => (GENERIC.has(w) ? 0.5 : 1) * (weight?.(w) ?? 1);
        // A keyword search often pairs an entity with a property. A match for
        // just the owner of a possessive is also insufficient evidence.
        const matched = content.filter(w => (hits.get(w) ?? 0) > 0);
        const ownerOnly = owner && matched.length === 1 && matched[0] === owner;
        if (!refs.length && content.length >= 2 && ownerOnly)
            return 0;
        if (!refs.length && content.length >= 2 && keywords && matched.length < 2) {
            // A reviewed alias can replace exactly one missing name. Never infer
            // the requested property from a stem, another sentence or a URL.
            const property = matched[0];
            if (content.length !== 2 || !property || projects.length !== 1 ||
                !identityWords.has(content.find(w => w !== property)) ||
                identityWords.has(property) || !tokens.has(property))
                return 0;
            const candidates = projectsInText(text);
            if (candidates.length !== 1 || !projectIds.has(candidates[0].id))
                return 0;
            const plain = text.replace(/https?:\/\/\S+|\S+@\S+/giu, " ");
            for (const clause of plain.split(/[.!?;。\r\n]+/u)) {
                if (!splitValue(clause).tokens.has(property))
                    continue;
                const found = projectsInText(clause);
                if (found.length === 1 && projectIds.has(found[0].id))
                    return 0.9;
            }
            return 0;
        }
        const onlyGeneric = content.length > 0 && !matched.length;
        const sum = words.reduce((s, w) => s + weightValue(w), 0);
        const lex = sum && !onlyGeneric ? words.reduce((s, w) => s + weightValue(w) * (hits.get(w) ?? 0), 0) / sum : 0;
        const project = projectIds.size > 0 && projectsInText(text).some(p => projectIds.has(p.id));
        if (projectIds.size && !project) {
            // A shared city alone is insufficient. A comparison can still
            // retrieve a second subject through independent terms.
            const independent = words.filter(w => !identityWords.has(w) && (hits.get(w) ?? 0) > 0);
            if (independent.length < 2)
                return 0;
        }
        return Math.max(lex, project ? 0.9 : 0, refs.length ? 0.9 : 0);
    }
    return Object.freeze({
        words,
        aliases,
        namesProject: projectIds.size > 0,
        rarity: (texts) => rarityOf(words, texts),
        score(text, weight) {
            return hasWorkReference(refs, text) ? scoreCandidate(text, weight) : 0;
        },
        accepts(text, semantic = 0) {
            // Similarity never overrides the identity of an explicitly named task.
            if (!hasWorkReference(refs, text))
                return false;
            const lex = scoreCandidate(text);
            return lex >= 0.18 || (semantic >= 0.72 && (!projectIds.size || lex > 0));
        },
    });
}
export function lexicalRelevance(query, text, projectsInText, weight) {
    return prepareMemoryQuery(query, projectsInText).score(text, weight);
}
export function relevantEnough(query, text, semantic = 0, identities) {
    return prepareMemoryQuery(query, identities).accepts(text, semantic);
}
/** Show a contiguous source window near the highest density of distinct
 * query words. Always retain source labels and the ending (claim status,
 * attribution or a later correction). Offsets refer to the unmodified text. */
export function memoryExcerpt(query, text, limit = 1400) {
    if (text.length <= limit)
        return text;
    const gap = " … [Auszug] … ";
    const lead = Math.min(180, Math.floor(limit / 5));
    const tail = Math.min(240, Math.floor(limit / 4));
    const width = limit - lead - tail - gap.length * 2;
    if (width < 80)
        return "";
    const words = new Set(queryWords(query).map(stem));
    const focus = workReferences(query);
    let start = lead;
    let best = 0;
    // A sliding window gives each distinct term one vote. Repetition and
    // boilerplate cannot drown out a second term in a later passage.
    const queue = [];
    let firstIndex = 0;
    const counts = new Map();
    for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
        const word = stem(m[0].normalize("NFC").toLocaleLowerCase("de"));
        if (!words.has(word))
            continue;
        const pos = m.index;
        while (firstIndex < queue.length && pos - queue[firstIndex].pos > width - 100) {
            const first = queue[firstIndex++];
            const n = counts.get(first.word) - 1;
            if (n)
                counts.set(first.word, n);
            else
                counts.delete(first.word);
        }
        if (firstIndex > 128 && firstIndex * 2 > queue.length) {
            queue.splice(0, firstIndex);
            firstIndex = 0;
        }
        queue.push({ word, pos });
        counts.set(word, (counts.get(word) ?? 0) + 1);
        const candidate = Math.max(lead, Math.min(text.length - tail - width, Math.floor((queue[firstIndex].pos + pos - width) / 2)));
        const bonus = focus.length && focus.some(r => r.number === word) &&
            hasWorkReference(focus, text.slice(candidate, candidate + width)) ? words.size + 1 : 0;
        if (counts.size + bonus >= best) {
            start = candidate;
            best = counts.size + bonus;
        }
    }
    const slice = (a, b) => {
        if (/[\uDC00-\uDFFF]/.test(text[a]))
            a++;
        if (/[\uD800-\uDBFF]/.test(text[b - 1]))
            b--;
        return text.slice(a, b);
    };
    if (start === lead)
        return slice(0, limit - tail - gap.length) + gap + slice(text.length - tail, text.length);
    if (start + width === text.length - tail)
        return slice(0, lead) + gap + slice(text.length - (limit - lead - gap.length), text.length);
    return slice(0, lead) + gap + slice(start, start + width) + gap + slice(text.length - tail, text.length);
}
export function boundedMemory(hits, maxChars = 6000, query = "") {
    const lines = [];
    let used = 0;
    for (const hit of hits) {
        const line = memoryExcerpt(query, hit.text);
        const size = line.length + 2 + Number(lines.length > 0);
        if (!line || used + size > maxChars)
            continue;
        lines.push("- " + line);
        used += size;
    }
    return lines.join("\n");
}
// The memory adapter only delivers already authorized candidates, no global database, no
// cross-account cache.
export async function searchApproved(load, evaluate, limit) {
    if (!Number.isSafeInteger(limit) || limit < 1)
        throw Error("Invalid search limit");
    return (await load()).map(hitsValue => ({ hit: hitsValue, score: evaluate(hitsValue) }))
        .filter(x => Number.isFinite(x.score) && x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit).map(x => x.hit);
}
// Preserve the existing module API for consumers.
export { stem as grundform };
export { rarity as seltenheit };
export { searchApproved as sucheFreigegeben };
