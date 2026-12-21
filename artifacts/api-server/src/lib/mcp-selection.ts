// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A cover is needed: Higgsfield reports 81 tools, and sending them completely at every model call
 * breaks every token limit. Only the selection was the problem so far, not the cover: the FIRST N
 * were simply taken, in the order in which the foreign server lists them. Lukas couldn't do what was
 * asked of him, not because he didn't understand, but because the tool wasn't in his box. Now it's
 * the purpose. Own file without dependencies, so that the decision is verifiable for itself, without
 * pulling half the server along.
 */

const MCP_IMPORTANT: RegExp[] = [
  /*
   * The INSTRUCTION is before the tool – and that is not a question of taste. Higgsfield delivers a
   * finished workflow for each multi-stage production: multi-scene narrative video, edit as a
   * timeline, figures that look the same across clips, subtitles burned into the pixels. The vendor
   * himself says that the workflow is to be loaded BEFORE it is generated. These two were not in the
   * list so far, so they fell to the end and under the cover. Lukas came up with mcp_search — only
   * he had no reason to know that they existed. He was able to build six clips with it, which were
   * individually good and together no film, without ever learning that the answer to it was finished
   * by the provider.
   */
  /^(get_workflow_instructions|get_workflow_bundle_file)$/,
  /^generate_(image|video|audio|3d)$/, // erzeugen: der Kern
  /^(models_explore|presets_show|show_characters)$/, // was steht zur Auswahl
  /^(show_generations|show_generation_by_ids|show_medias|job_display|jobs_wait)$/, // nachsehen und blaettern
  /^(media_upload|media_import_url|media_confirm)$/, // eigenes Material hineinbringen
  /^(upscale_|outpaint_|reframe$|remove_background)/, // bearbeiten statt neu erzeugen
  /^(video_analysis_|virality_predictor)/, // auswerten
  /^(balance|show_plans_and_credits)$/, // was es kostet
];

/**
 * Sort by purpose: Important first, within one stage the order of the server is preserved, the rest
 * hangs at the back and falls under the lid first.
 */
export function sortMcpTools<T extends { name: string }>(tools: T[]): T[] {
  const rang = (name: string) => {
    const i = MCP_IMPORTANT.findIndex((re) => re.test(name));
    return i === -1 ? MCP_IMPORTANT.length : i;
  };
  return tools
    .map((tool, i) => ({ tool, rang: rang(tool.name), i }))
    .sort((a, b) => a.rang - b.rang || a.i - b.i)
    .map((e) => e.tool);
}

// Preserve the existing module API for consumers.
export { sortMcpTools as ordneMcpWerkzeuge };
