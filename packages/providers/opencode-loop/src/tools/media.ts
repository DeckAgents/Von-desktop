import type { HostServices } from "../runtime/host-services.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makeMediaTools(host?: HostServices): ReadonlyArray<ToolRegistration> {
  const tools: ToolRegistration[] = [];

  if (host?.generateImage) {
    tools.push({
      definition: {
        name: "image_generate",
        description:
          "Generate an image via a connected image provider in 9Router and save it into the workspace.",
        parameters: {
          type: "object",
          properties: {
            prompt: { type: "string", description: "Image description prompt." },
            model: { type: "string", description: "Optional image model id from 9Router." },
            size: { type: "string", description: "Optional dimensions (e.g. '1024x1024')." },
            output_path: {
              type: "string",
              description: "Optional relative or absolute save path.",
            },
          },
          required: ["prompt"],
        },
      },
      execute: async (input, ctx) => {
        const prompt = typeof input["prompt"] === "string" ? input["prompt"].trim() : "";
        if (!prompt) throw new ToolError("image_generate requires a non-empty prompt");
        try {
          return truncateToolOutput(
            await host.generateImage!({
              prompt,
              model:
                typeof input["model"] === "string" ? input["model"].trim() || undefined : undefined,
              size:
                typeof input["size"] === "string" ? input["size"].trim() || undefined : undefined,
              cwd: ctx.cwd,
              outputPath:
                typeof input["output_path"] === "string"
                  ? input["output_path"].trim() || undefined
                  : undefined,
              signal: ctx.signal,
            }),
          );
        } catch (err) {
          throw new ToolError(err instanceof Error ? err.message : String(err));
        }
      },
    });
  }

  if (host?.generateVideo) {
    tools.push({
      definition: {
        name: "video_generate",
        description:
          "Generate a video via a connected video provider in 9Router and save it into the workspace.",
        parameters: {
          type: "object",
          properties: {
            prompt: { type: "string", description: "Video description prompt." },
            model: { type: "string", description: "Optional video model id from 9Router." },
            output_path: {
              type: "string",
              description: "Optional relative or absolute save path.",
            },
          },
          required: ["prompt"],
        },
      },
      execute: async (input, ctx) => {
        const prompt = typeof input["prompt"] === "string" ? input["prompt"].trim() : "";
        if (!prompt) throw new ToolError("video_generate requires a non-empty prompt");
        try {
          return truncateToolOutput(
            await host.generateVideo!({
              prompt,
              model:
                typeof input["model"] === "string" ? input["model"].trim() || undefined : undefined,
              cwd: ctx.cwd,
              outputPath:
                typeof input["output_path"] === "string"
                  ? input["output_path"].trim() || undefined
                  : undefined,
              signal: ctx.signal,
            }),
          );
        } catch (err) {
          throw new ToolError(err instanceof Error ? err.message : String(err));
        }
      },
    });
  }

  return tools;
}
