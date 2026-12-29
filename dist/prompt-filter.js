let filter = null;
export function setPromptFilter(f) {
    filter = f;
}
export function filterText(text) {
    return filter && text.includes("{{") ? filter(text) : text;
}
function filterContent(content) {
    if (typeof content === "string")
        return filterText(content);
    if (Array.isArray(content)) {
        let updated;
        content.forEach((part, index) => {
            if (!part || typeof part !== "object" || typeof part.text !== "string")
                return;
            const text = filterText(part.text);
            if (text === part.text)
                return;
            (updated ??= content.slice())[index] = { ...part, text };
        });
        return updated ?? content;
    }
    return content;
}
/** Messages and tool definitions in one go, unchanged when nothing is done. */
export function filterCall(messages, tools) {
    if (!filter)
        return { messages, tools };
    // Per-model continuation data is attached to the original object via a
    // WeakMap. Keep identity on no-ops, never transfer it across actual edits.
    let updated;
    messages.forEach((message, index) => {
        if (!message || !("content" in message))
            return;
        const content = filterContent(message.content);
        if (content === message.content)
            return;
        (updated ??= messages.slice())[index] = { ...message, content };
    });
    let toolsValue = tools;
    if (tools?.length) {
        const raw = JSON.stringify(tools);
        if (raw.includes("{{"))
            toolsValue = JSON.parse(filterText(raw));
    }
    return { messages: updated ?? messages, tools: toolsValue };
}
// Preserve the existing module API for consumers.
export { setPromptFilter as setzePromptFilter };
export { filterText as filtereText };
export { filterCall as filtereAufruf };
