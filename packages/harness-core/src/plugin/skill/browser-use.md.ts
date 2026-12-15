export default `<!--
  Built-in skill. Name and description are registered in code at
  packages/harness-core/src/plugin/skill.ts. The body below becomes the skill's
  content.
-->

# Browser Use

Use this skill when the user wants to operate the browser or invokes \`/browser-use\`.

## Tool

Use the single \`browser\` tool to drive the shared Browser in the user's sidebar. Pass a complete natural-language goal in \`task\` and an optional starting \`url\`:

\`\`\`json
{ "task": "Go to example.com, find the pricing page, and report the plan prices", "url": "https://example.com" }
\`\`\`

- Complete any multi-step web goal autonomously in one \`browser({ task, url })\` call instead of looping through many small calls.
- Include all relevant context, constraints, and the expected outcome in \`task\`.
- The browser uses the user's active profile and sessions and is visible in the sidebar. If a step is blocked, captcha-gated, or requires credentials the user must provide, report that blocker.
- Only use explicit low-level actions when the user asks for a specific step-by-step interaction.

## Response

When the browser call finishes, always reply in chat with a concise summary of what you did: the pages visited, the key findings or outcome, and any blockers or next steps.
`;
