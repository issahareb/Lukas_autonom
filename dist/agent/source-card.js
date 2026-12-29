export const SOURCE_LIMIT = 12;
const MARK = "lukas.research.v1";
export function sourceCardStep(card) {
    return {
        tool: "source_review",
        input: MARK,
        result: JSON.stringify(card),
        ok: true,
        ms: 0,
    };
}
export function isSourceCard(step) {
    return (step?.tool === "source_review" &&
        step.input === MARK &&
        step.ok === true &&
        step.ms === 0);
}
/** Older clients still see a regular diagnostic step. A tool cannot announce
 * verification by placing a matching string inside its own output. */
export function readSourceCard(steps) {
    const found = steps.filter(isSourceCard);
    if (found.length !== 1 ||
        typeof found[0].result !== "string" ||
        found[0].result.length > 5000)
        return null;
    try {
        const report = JSON.parse(found[0].result);
        if (!Array.isArray(report?.links) ||
            report.links.length > SOURCE_LIMIT ||
            typeof report.repeatedHost !== "boolean" ||
            typeof report.repeatedQuote !== "boolean" ||
            typeof report.truncated !== "boolean" ||
            Object.keys(report).length !== 4)
            return null;
        for (const link of report.links) {
            if (!link ||
                Object.keys(link).length !== 3 ||
                typeof link.host !== "string" ||
                !/^[a-z0-9._:\[\]-]{1,253}$/i.test(link.host) ||
                !["page", "listing", "data", "unread"].includes(link.kind) ||
                !["found", "missing", "unverified", "none"].includes(link.quote) ||
                (link.kind !== "page" && ["found", "missing"].includes(link.quote)))
                return null;
        }
        return report;
    }
    catch {
        return null;
    }
}
