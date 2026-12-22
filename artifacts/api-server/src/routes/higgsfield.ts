// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { routesHiggsfieldMessages as localizedCopy } from "../locales/de";
import { Router } from "express";
import { reserveDirectAttempt } from "@workspace/lukas-core/usage/direct-spend";
import { db, pool } from "@workspace/db";
import { studioKey, trustedStudio } from "../plugins/market";
import { loadEmergencyStop } from "../lib/emergency-stop";
import { reviewTool } from "../lib/mcp-contract";
import { mediaJobsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { HIGGSFIELD_PROMPT_SYSTEM } from "../lib/lukas-soul.js";
import { recordEmotion } from "../lib/emotion-engine";
import { logger } from "../lib/logger";
import { recordDebugEvent } from "../lib/debug-log";
import {
  activeServers,
  callMcpTool,
  extractMediaUrl,
  extractJobId,
  pollMcpJob,
  importMediaUrl,
} from "../lib/mcp";
import { directRoute } from "../lib/ai/model-router";
import { callLukasModel } from "../lib/ai/model-client";
import {
  resolveHiggsfieldModel,
  higgsfieldMediaType,
  HIGGSFIELD_MODELS,
} from "../lib/higgsfield-models";

const router = Router();

const HIGGSFIELD_BASE = "https://platform.higgsfield.ai";

async function studioTool(name: string) {
  const suitable = (await activeServers()).filter(server => trustedStudio(server.url) &&
    server.tools.some(tool => tool.name === name));
  if (suitable.length > 1) throw Error("Multiple Higgsfield connections");
  return suitable[0] ? { server: suitable[0], tool: name } : null;
}

// GENERATE PROMPT Strategy Gemstone Model Skills — — — — – — — —
router.post("/higgsfield/generate-prompt", async (req, res) => {
  try {
    const { vision, mediaType, style, imageUrl, model } = req.body;
    if (!vision || !mediaType)
      return void res.status(400).json({ error: "vision and mediaType required" });

    const userPrompt = localizedCopy.userPromptCreatePerfectHiggsfieldPromptFollowing(`${vision}`, `${mediaType === "video" ? "Video (image-to-video)" : "Bild (text-to-image)"}`, `${style ? `STIL-HINT: ${style}` : ""}`, `${imageUrl ? localizedCopy.referenceImage(`${imageUrl}`) : ""}`, `${model ? localizedCopy.requestedModel(`${model}`) : ""}`);

    const response = await callLukasModel({
      quelle: "studio",
      route: directRoute("general"),
      maxTokens: 4096,
      messages: [
        { role: "system", content: HIGGSFIELD_PROMPT_SYSTEM },
        { role: "user", content: userPrompt },
      ],
    });

    const text = response.content;

    let parsed: Record<string, unknown>;
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);
    } catch {
      return void res.status(500).json({ error: "Failed to parse AI response", raw: text });
    }

    /*
     * What the model suggests is pulled onto something worthwhile here. Two things that operators
     * noticed: first, a picture had a duration — meaningless, a picture has none. It simply came
     * from the fact that the value of the model was passed through unchecked. Secondly, the model
     * name must exist in the MCP catalogue; otherwise a freely invented name will only occur when it
     * is generated.
     */
    const type = mediaType === "video" ? "video" : "image";
    res.json({
      prompt: parsed.prompt ?? "",
      negativePrompt: parsed.negativePrompt ?? null,
      suggestedModel: resolveHiggsfieldModel(type, parsed.suggestedModel as string | undefined),
      aspectRatio: parsed.aspectRatio ?? "16:9",
      duration: type === "video" ? Number(parsed.duration ?? 5) : null,
      reasoning: parsed.reasoning ?? "",
    });
  } catch (err: unknown) {
    console.error("Prompt generation error:", err);
    res.status(500).json({ error: "Failed to generate prompt" });
  }
});

// GENERATE MEDIA
router.post("/higgsfield/generate", async (req, res) => {
  try {
    const { model, prompt, imageUrl, aspectRatio, duration, resolution, vision } = req.body;
    if (!model || !prompt)
      return void res.status(400).json({ error: "model and prompt required" });

    /*
     * Searching for "video" in the name worked as long as the model names were long paths
     * ("...image-to-video"). The catalog IDs are called seedance_2_5 or soul_2 — there is nothing
     * about video in it.
     */
    const mediaType = higgsfieldMediaType(model);
    if (typeof model !== "string" || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(model)) return void res.sendStatus(400);
    if ((await loadEmergencyStop()).aktiv) return void res.sendStatus(409);
    const viaMcp = await studioTool(mediaType === "video" ? "generate_video" : "generate_image");
    const apiKey = viaMcp ? null : await studioKey(pool);

    const [job] = await db
      .insert(mediaJobsTable)
      .values({
        model,
        prompt,
        vision: vision ?? null,
        status: "pending",
        mediaType,
        requestId: null,
        resultUrl: null,
      })
      .returning();

    /*
     * First MCP. The studio called Higgsfield directly via REST API and its own key, although next
     * to it was a finished MCP connection with OAuth. Two routes to the same provider, one of which
     * is maintained, are going to break up sooner or later — and the key route needs additional
     * access, which you have to renew separately. Who has only set the key so far, does not notice
     * the changeover.
     */

    if (viaMcp) {
      try {
        /*
         * The arguments must be in line with the MCP scheme, not the old REST body. Three concrete
         * differences that failed: - "model" is mandatory and must be a catalogue ID. - "image_url"
         * and "resolution" do not exist there. A reference image goes over medias[] with a media_id,
         * explicitly NOT as an https address — for this the URL must be imported beforehand. -
         * "duration" exists only in the video.
         */
        const catalogModel = resolveHiggsfieldModel(mediaType, model);
        const args: Record<string, unknown> = { prompt, model: catalogModel };
        if (aspectRatio) args.aspect_ratio = aspectRatio;
        if (duration && mediaType === "video") args.duration = Number(duration);

        if (imageUrl) {
          const mediaId = await importMediaUrl(viaMcp.server, String(imageUrl));
          if (mediaId) {
            args.medias = [{ value: mediaId, role: mediaType === "video" ? "start_image" : "image" }];
          } else {
            // Rather, generate without a reference image than with a field that the server discards
            // – but visible, instead of swallowing it.
            logger.warn({ imageUrl }, "Reference image not importable, generate without");
          }
        }

        const text = await callMcpTool(viaMcp.server.id, viaMcp.tool, args, undefined, reviewTool(viaMcp.server, viaMcp.tool));

        /*
         * MCP responses are text. Two cases: - The answer already contains the finished file ->
         * finished. - It contains an order number -> which MUST be included in the requestId,
         * otherwise no one can ask later. Exactly on this was a picture 20 minutes on "processing":
         * without number there was nothing with which you could have re-enacted.
         */
        const url = extractMediaUrl(text);
        const jobId = url ? null : extractJobId(text);
        const requestId = `mcp:${viaMcp.server.id}:${jobId ?? ""}`;

        // Without a URL and without a number, nothing can ever come up with it – then the job has
        // failed and says so, instead of running forever.
        const status = url ? "completed" : jobId ? "processing" : "failed";

        await db
          .update(mediaJobsTable)
          .set({
            requestId,
            status,
            resultUrl: url ?? null,
            error:
              status === "failed"
                ? localizedCopy.whereMcpServerDidNotReturn(`${text.slice(0, 900)}`)
                : null,
            updatedAt: new Date(),
          })
          .where(eq(mediaJobsTable.id, job.id));
        job.requestId = requestId;
        job.status = status;
        job.resultUrl = url ?? null;

        return void res.status(202).json({
          ...job,
          createdAt: job.createdAt.toISOString(),
          updatedAt: job.updatedAt.toISOString(),
        });
      } catch (mcpErr) {
        const reason = `MCP-Server "${viaMcp.server.name}": ${
          mcpErr instanceof Error ? mcpErr.message : String(mcpErr)
        }`;
        logger.error({ err: mcpErr, model }, reason);
        recordDebugEvent("higgsfield/generate", reason);
        await db
          .update(mediaJobsTable)
          .set({ status: "failed", error: reason, updatedAt: new Date() })
          .where(eq(mediaJobsTable.id, job.id));
        job.status = "failed";
        job.error = reason;
        return void res.status(202).json({
          ...job,
          createdAt: job.createdAt.toISOString(),
          updatedAt: job.updatedAt.toISOString(),
        });
      }
    }

    if (apiKey) {
      try {
        const body: Record<string, unknown> = { prompt };
        if (imageUrl) body.image_url = imageUrl;
        if (aspectRatio) body.aspect_ratio = aspectRatio;
        if (duration && mediaType === "video") body.duration = duration;
        if (resolution) body.resolution = resolution;

        await reserveDirectAttempt("higgsfield", model, 1, "studio");
        const response = await fetch(`${HIGGSFIELD_BASE}/${model}`, {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: `Key ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        });

        if (response.ok) {
          const data = (await response.json()) as Record<string, unknown>;
          const requestId = (data.id ?? data.request_id ?? data.requestId) as string | undefined;
          if (requestId) {
            await db
              .update(mediaJobsTable)
              .set({ requestId, status: "processing", updatedAt: new Date() })
              .where(eq(mediaJobsTable.id, job.id));
            job.requestId = requestId;
            job.status = "processing";
          }
        } else {
          const reason = "Higgsfield API " + response.status;
          logger.error({ status: response.status, model }, reason);
          recordDebugEvent("higgsfield/generate", reason);
          await db
            .update(mediaJobsTable)
            .set({ status: "failed", error: reason, updatedAt: new Date() })
            .where(eq(mediaJobsTable.id, job.id));
          job.status = "failed";
          job.error = reason;
        }
      } catch (apiErr) {
        const reason = localizedCopy.reasonHiggsfieldNotAvailable(`${apiErr instanceof Error ? apiErr.message : String(apiErr)}`);
        logger.error({ err: apiErr, model }, reason);
        recordDebugEvent("higgsfield/generate", reason);
        await db
          .update(mediaJobsTable)
          .set({ status: "failed", error: reason, updatedAt: new Date() })
          .where(eq(mediaJobsTable.id, job.id));
        job.status = "failed";
        job.error = reason;
      }
    } else {
      // Neither MCP connection nor keys — honestly mark as failed instead of leaving the job forever
      // on "processing".
      const reason =
        localizedCopy.reasonNoWayHiggsfieldUnderMcp;
      recordDebugEvent("higgsfield/generate", reason);
      await db
        .update(mediaJobsTable)
        .set({ status: "failed", error: reason, updatedAt: new Date() })
        .where(eq(mediaJobsTable.id, job.id));
      job.status = "failed";
      job.error = reason;
    }

    res.status(202).json({
      ...job,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    });
  } catch (err) {
    console.error("Generate media error:", err);
    res.status(500).json({ error: "Failed to submit generation request" });
  }
});

// ── STATUS ─────────────────────────────────────────────────────────────────
/*
 * The studio model catalog. The dashboard is designed to show the selection without running the list
 * a second time — two lists break up sooner or later, and that's exactly why the old model choice
 * failed.
 */
router.get("/higgsfield/models", (_req, res) => {
  res.json(HIGGSFIELD_MODELS);
});

router.get("/higgsfield/status/:requestId", async (req, res) => {
  try {
    const { requestId } = req.params;


    const [job] = await db
      .select()
      .from(mediaJobsTable)
      .where(eq(mediaJobsTable.requestId, requestId));

    if (!job) return void res.status(404).json({ error: "Job not found" });

    /*
     * The number is not the Higgsfield REST API — asking for it would run into a 404 each time, but
     * instead it would ask for it from the MCP server itself. I had completely forgotten that on the
     * first throw: the order went to "processing" and stayed there forever, because no one was
     * following up.
     */
    const overMcp = job.requestId?.startsWith("mcp:") ?? false;

    if (overMcp && job.status === "processing" && job.requestId) {
      const [, serverIdText, jobId] = job.requestId.split(":");
      const serverId = Number.parseInt(serverIdText ?? "", 10);

      const cancel = async (reasonValue: string) => {
        await db
          .update(mediaJobsTable)
          .set({ status: "failed", error: reasonValue, updatedAt: new Date() })
          .where(eq(mediaJobsTable.id, job.id));
        job.status = "failed";
        job.error = reasonValue;
      };

      if (!Number.isInteger(serverId) || !jobId) {
        /*
         * The first version of the orders is just mcp:<slug> — without the order number, there's
         * nothing to ask for.
         */
        await cancel(
          localizedCopy.orderOlderVersionWithoutOrder,
        );
      } else {
        try {
          const approved = (await activeServers()).find(s => s.id === serverId && trustedStudio(s.url));
          if (!approved) throw Error("Studio connection unavailable");
          const url = await pollMcpJob(approved, jobId);
          if (url) {
            await db
              .update(mediaJobsTable)
              .set({ status: "completed", resultUrl: url, error: null, updatedAt: new Date() })
              .where(eq(mediaJobsTable.id, job.id));
            job.status = "completed";
            job.resultUrl = url;
          } else if (Date.now() - job.createdAt.getTime() > 20 * 60 * 1000) {
            // After 20 minutes without a result, it is no longer "running"; a task that never
            // reaches a final state is worse than one that fails honestly.
            await cancel(
              localizedCopy.overMinutesNoResultMcp,
            );
          }
        } catch (err) {
          logger.warn({ err, requestId: job.requestId }, "MCP status query failed");
        }
      }
    }

    const apiKey = !overMcp && job.status === "processing" ? await studioKey(pool) : null;
    if (!overMcp && apiKey && job.status === "processing" && job.requestId) {
      try {
        const response = await fetch(
          `${HIGGSFIELD_BASE}/requests/${encodeURIComponent(job.requestId)}/status`,
          { redirect: "error", signal: AbortSignal.timeout(15000), headers: { Authorization: `Key ${apiKey}` } }
        );

        if (response.ok) {
          const data = (await response.json()) as Record<string, unknown>;
          const newStatus = data.status as string | undefined;
          const outputUrl = (data.output ?? data.result ?? data.url) as string | undefined;

          let mapped = job.status;
          if (newStatus === "succeeded" || newStatus === "completed") mapped = "completed";
          else if (newStatus === "failed") mapped = "failed";
          else if (newStatus === "processing" || newStatus === "in-progress") mapped = "processing";

          if (mapped !== job.status || outputUrl) {
            // Finished creations please Lukas, failed worm him (job.status is always "processing"
            // here - every change is new).
            if (mapped === "completed") {
              recordEmotion({
                emotion: "joy",
                valence: 0.4,
                intensity: 0.4,
                cause: `${job.mediaType === "video" ? "Video" : "Bild"} fertig generiert: ${(job.vision ?? job.prompt).slice(0, 80)}`,
                source: "media",
              }).catch(() => {});
            } else if (mapped === "failed") {
              recordEmotion({
                emotion: "frustration",
                valence: -0.4,
                intensity: 0.4,
                cause: `Media-Generierung fehlgeschlagen: ${(job.vision ?? job.prompt).slice(0, 80)}`,
                source: "media",
              }).catch(() => {});
            }
            const [updated] = await db
              .update(mediaJobsTable)
              .set({
                status: mapped,
                resultUrl: outputUrl ?? job.resultUrl,
                updatedAt: new Date(),
              })
              .where(eq(mediaJobsTable.id, job.id))
              .returning();
            return void res.json({
              ...updated,
              createdAt: updated.createdAt.toISOString(),
              updatedAt: updated.updatedAt.toISOString(),
            });
          }
        }
      } catch {}
    }

    res.json({
      ...job,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to get status" });
  }
});

// ALL JOBS
router.get("/higgsfield/jobs", async (req, res) => {
  try {
    const jobs = await db
      .select()
      .from(mediaJobsTable)
      .orderBy(desc(mediaJobsTable.createdAt))
      .limit(50);

    res.json(
      jobs.map((j) => ({
        ...j,
        createdAt: j.createdAt.toISOString(),
        updatedAt: j.updatedAt.toISOString(),
      }))
    );
  } catch (err) {
    res.status(500).json({ error: "Failed to get jobs" });
  }
});

export default router;
