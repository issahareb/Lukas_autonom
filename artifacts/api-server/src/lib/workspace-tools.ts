// SPDX-License-Identifier: AGPL-3.0-only
import { checkPrivateCommand } from "./workspace-safety";
// Only the dedicated, isolated workspace adapter supports this contract.
const operations = ["exec", "read_file", "write_file", "view_image"];
export const workspaceTools = new Set(operations);
export const workspaceSchemas = new Set([
  "mcp_call",
  "mcp_find_tool",
  "lies_ergebnis",
]);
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
      tool: {
        type: "string",
        enum: [
          ...operations,
          ...operations.map((name) => "mcp__workspace__" + name),
        ],
      },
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
  x === undefined ||
  (typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max);

// Validate before policy and dispatch. Never infer or execute a command from
// corrupted tool names, XML fragments or tool output, even for read requests.
export function checkWorkspaceCall(
  name: string,
  input: Record<string, unknown>,
): void {
  if (
    name === "check_schedule" ||
    name === "check_observation" ||
    name === "mcp_find_tool" ||
    name === "lies_ergebnis"
  )
    return;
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
  const op =
    typeof input.tool === "string"
      ? input.tool.replace(/^mcp__workspace__/, "")
      : "";
  const args = input.args as Record<string, unknown>;
  if (!workspaceTools.has(op)) return reject();
  const advice =
    "For " + op + " use args fields " + fields[op].join(", ") + ".";
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !fields[op].includes(k))
  )
    return reject(advice);
  if (op === "exec") {
    if (!nonblank(args.command) || !inRange(args.timeout, 5, 1800))
      return reject(advice);
    checkPrivateCommand(args.command as string);
  } else if (
    !nonblank(args.path) ||
    (op === "write_file" && typeof args.content !== "string") ||
    (op === "view_image" &&
      args.ocr !== undefined &&
      typeof args.ocr !== "boolean") ||
    !inRange(args.offset, 0, Number.MAX_SAFE_INTEGER) ||
    !inRange(args.limit, 1, 30000)
  )
    reject(advice);
}

const emptyNotice =
  "\n[No search evidence. Check source coverage. If permitted, switch to an independent primary source instead of repeating empty searches. Respect denials and rate limits. Otherwise report the gap.]";

export function workspaceSearch(
  tool: unknown,
  result: string,
): "empty" | "hits" | undefined {
  if (
    (tool !== "exec" && tool !== "mcp__workspace__exec") ||
    !result.startsWith("[exit 0]\n") ||
    result.length > 10_000 + emptyNotice.length
  )
    return;
  const body = result.endsWith(emptyNotice)
    ? result.slice(0, -emptyNotice.length)
    : result;
  if (body.length > 10_000) return;
  try {
    const data = JSON.parse(body.slice(9));
    if (
      !nonblank(data?.query) ||
      !Array.isArray(data.results) ||
      !Number.isSafeInteger(data.count)
    )
      return;
    if (data.count === 0 && data.results.length === 0) return "empty";
    if (data.count > 0 && data.results.length > 0) return "hits";
  } catch {
    // Mixed output is not a structured search response.
  }
  return undefined;
}

// A success exit is not evidence. Diagnostics are advice only. They never
// grant tool access or cause an automatic retry, install or model switch.
export function workspaceFeedback(tool: unknown, result: string): string {
  if (
    workspaceSearch(tool, result) === "empty" &&
    !result.endsWith(emptyNotice)
  )
    return result + emptyNotice;
  return result;
}

export function workspaceFailureHint(text: string): string {
  if (/ModuleNotFoundError:|ImportError:|: command not found\b/.test(text))
    return "\n[Check the active interpreter, installed tools and documented local alternatives. Test a small input before processing the full set. Preserve partial output. Do not install untrusted dependencies.]";
  if (
    /Torch not compiled with CUDA|no NVIDIA driver|CUDA (?:error|out of memory)|not linked with support for cuda|no CUDA GPUs|CUDA is not available/i.test(
      text,
    )
  )
    return "\n[Check accelerator availability, model device and supported precision. If permitted and supported, test a small CPU input with compatible weights and dtype. Verify output before scaling up. Report unsupported hardware honestly.]";
  return "";
}

// Tagged only after an authenticated workspace tool returns a command exit.
// A transport or authentication failure must never acquire this type.
export class WorkspaceExitError extends Error {}

export function fileOnlyWorkspace(parameters: unknown) {
  // Restrict only our own isolated schema. Unknown schemas fail closed.
  if (parameters !== workspaceSchema.parameters) return;
  const { properties } = workspaceSchema.parameters;
  const { command, timeout, ...fileProps } = properties.args.properties;
  return {
    ...workspaceSchema.parameters,
    properties: {
      ...properties,
      tool: {
        ...properties.tool,
        enum: properties.tool.enum.filter(
          (op) => op !== "exec" && op !== "mcp__workspace__exec",
        ),
      },
      args: { ...properties.args, properties: fileProps, required: ["path"] },
    },
  };
}
