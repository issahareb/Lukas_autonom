// SPDX-License-Identifier: AGPL-3.0-only
// Only the dedicated, isolated workspace adapter supports this contract.
const operations = ["exec", "read_file", "write_file", "view_image"];
export const workspaceTools = new Set(operations);
export const workspaceSchemas = new Set(["mcp_call", "mcp_find_tool", "lies_ergebnis"]);
const example = '{"server":"workspace","tool":"exec","args":{"command":"pwd"}}';

export const workspaceSchema = {
  description:
    "Use one workspace operation. Put arguments in a separate JSON object, never inside tool. " +
    "exec needs command, read_file and view_image need path, write_file needs path and content. Example: " +
    example,
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["tool", "args"],
    properties: {
      server: { type: "string", enum: ["workspace"] },
      tool: { type: "string", enum: [...operations, ...operations.map((name) => "mcp__workspace__" + name)] },
      args: {
        type: "object",
        additionalProperties: false,
        properties: {
          command: { type: "string" },
          timeout: { type: "integer", minimum: 5, maximum: 1800 },
          path: { type: "string" },
          content: { type: "string" },
          ocr: { type: "boolean" },
          offset: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 30000 },
        },
      },
    },
  },
};

const fields: Record<string, string[]> = {
  exec: ["command", "timeout"],
  read_file: ["path", "offset", "limit"],
  write_file: ["path", "content"],
  view_image: ["path", "ocr"],
};
const nonblank = (x: unknown) => typeof x === "string" && x.trim().length > 0;
const inRange = (x: unknown, min: number, max: number) =>
  x === undefined || (typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max);

// Validate before policy and dispatch. Never infer or execute a command from
// corrupted tool names, XML fragments or tool output, even for read requests.
export function checkWorkspaceCall(name: string, input: Record<string, unknown>): void {
  if (name === "mcp_find_tool" || name === "lies_ergebnis") return;
  const reject = (why = "Unknown operation or malformed arguments.") => {
    throw Error(
      "Tool unavailable in isolated workspace. Nothing executed. " +
        why +
        " Use mcp_call with separate tool and args fields, no XML. " +
        "Example shape only: " +
        example +
        ". For other operations check mcp_find_tool. Call lies_ergebnis directly.",
    );
  };
  if (
    name !== "mcp_call" ||
    !input ||
    (input.server !== undefined && input.server !== "workspace") ||
    Object.keys(input).some((k) => !["server", "tool", "args"].includes(k))
  )
    return reject();
  const op = typeof input.tool === "string" ? input.tool.replace(/^mcp__workspace__/, "") : "";
  const args = input.args as Record<string, unknown>;
  if (!workspaceTools.has(op)) return reject();
  const advice = "For " + op + " use args fields " + fields[op].join(", ") + ".";
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !fields[op].includes(k))
  )
    return reject(advice);
  if (op === "exec") {
    if (!nonblank(args.command) || !inRange(args.timeout, 5, 1800)) reject(advice);
  } else if (
    !nonblank(args.path) ||
    (op === "write_file" && typeof args.content !== "string") ||
    (op === "view_image" && args.ocr !== undefined && typeof args.ocr !== "boolean") ||
    !inRange(args.offset, 0, Number.MAX_SAFE_INTEGER) ||
    !inRange(args.limit, 1, 30000)
  )
    reject(advice);
}

// A successful process exit does not establish that a search found evidence.
// Only annotate a complete, unambiguous response. Never run follow-up requests here.
export function workspaceFeedback(tool: unknown, result: string): string {
  if (
    (tool !== "exec" && tool !== "mcp__workspace__exec") ||
    !result.startsWith("[exit 0]\n") ||
    result.length > 10_000
  )
    return result;
  const body = result.slice(9).trim();
  if (!body.startsWith("{")) return result;
  try {
    const data = JSON.parse(body);
    if (
      nonblank(data.query) &&
      data.count === 0 &&
      Array.isArray(data.results) &&
      data.results.length === 0
    ) {
      return (
        result +
        "\n[No search evidence. Check source coverage. If permitted, switch to an independent primary source instead of repeating empty searches. Respect denials and rate limits. Otherwise report the gap.]"
      );
    }
  } catch {
    /* Mixed output is not a structured search response. */
  }
  return result;
}

// Tagged only after an authenticated workspace tool returns a command exit.
// A transport or authentication failure must never acquire this type.
export class WorkspaceExitError extends Error {}

export function fileOnlyWorkspace(parameters: unknown) {
  // Restrict only our own isolated schema. Unknown schemas fail closed.
  if (parameters !== workspaceSchema.parameters) return;
  const {properties} = workspaceSchema.parameters;
  const {command, timeout, ...fileProps} = properties.args.properties;
  return {
    ...workspaceSchema.parameters,
    properties: {
      ...properties,
      tool: {...properties.tool, enum: properties.tool.enum.filter(op => op !== "exec" && op !== "mcp__workspace__exec")},
      args: {...properties.args, properties:fileProps, required:["path"]},
    },
  };
}
