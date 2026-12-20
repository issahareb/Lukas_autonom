// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { fileProblem } from "@workspace/lukas-core/agent/file-validation";
import { checkWorkspaceCall } from "./workspace-tools";
import { unconfirmedObservation } from "./workspace-evidence";

// Only the isolated workspace has this file contract. Other connectors may
// accept arbitrary drafts and their file semantics must not be inferred.
export function checkWorkspaceSubmission(name: string, input: Record<string,unknown>) {
  checkWorkspaceCall(name,input);
  if (name!=="mcp_call" || !["write_file","mcp__workspace__write_file"].includes(String(input.tool))) return;
  const {path,content} = input.args as {path:string;content:string};
  const reason=fileProblem(path,content) ??
    (/\.json$/i.test(path) && unconfirmedObservation(content) ? "Unconfirmed source, quote or pixel bounds." : undefined);
  if (reason) throw Error("File rejected before sending. "+reason);
}
