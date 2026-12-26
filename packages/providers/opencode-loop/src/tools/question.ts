import type { QuestionPrompt } from "../types.ts";
import { ToolError, type ToolRegistration } from "./common.ts";

export const questionTool: ToolRegistration = {
  definition: {
    name: "question",
    description:
      "Ask the user one or more structured clarifying questions with labeled options and wait for their answers.",
    parameters: {
      type: "object",
      properties: {
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              header: { type: "string" },
              question: { type: "string" },
              multiSelect: { type: "boolean" },
              allowCustomAnswer: { type: "boolean" },
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    description: { type: "string" },
                  },
                  required: ["label"],
                },
              },
            },
            required: ["question"],
          },
        },
      },
      required: ["questions"],
    },
  },
  execute: async (input, ctx) => {
    const raw = input["questions"];
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new ToolError("question requires a non-empty questions array");
    }
    const questions: QuestionPrompt[] = raw.map((item, idx) => {
      const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const qText = typeof rec["question"] === "string" ? rec["question"].trim() : "";
      if (!qText) throw new ToolError(`questions[${idx}] is missing question text`);
      const opts = Array.isArray(rec["options"])
        ? rec["options"]
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
            .map((o) => ({
              label: typeof o["label"] === "string" ? o["label"].trim() : String(o["label"] ?? ""),
              description: typeof o["description"] === "string" ? o["description"].trim() : "",
            }))
            .filter((o) => o.label.length > 0)
        : [];
      return {
        id: typeof rec["id"] === "string" && rec["id"].trim() ? rec["id"].trim() : `q_${idx + 1}`,
        header:
          typeof rec["header"] === "string" && rec["header"].trim()
            ? rec["header"].trim()
            : `Question ${idx + 1}`,
        question: qText,
        options: opts,
        ...(rec["multiSelect"] === true ? { multiSelect: true } : {}),
        ...(rec["allowCustomAnswer"] !== false ? { allowCustomAnswer: true } : {}),
      };
    });

    if (!ctx.onAskQuestions) {
      throw new ToolError("User question prompt handler is not available in this session.");
    }
    const answers = await ctx.onAskQuestions(questions);
    if (!answers) {
      throw new ToolError("The user dismissed the question prompt without answering.");
    }
    return questions
      .map((q, idx) => {
        const vals = answers[idx] ?? [];
        return `${q.header}: ${vals.length > 0 ? vals.join(", ") : "(no answer)"}`;
      })
      .join("\n");
  },
};
