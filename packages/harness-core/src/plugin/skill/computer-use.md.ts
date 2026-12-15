export default `<!--
  Built-in skill. Name and description are registered in code at
  packages/harness-core/src/plugin/skill.ts. The body below becomes the skill's
  content.
-->

# Computer Use

Use this skill when the user wants to operate the virtual desktop or invokes \`/computer-use\`.

## Tool

Use the \`computer\` tool to drive the virtual desktop shown in \`AiScreenPanel\`.

- For multi-step desktop goals, pass a complete \`task\` so the \`computer\` tool can work autonomously through the screenshots and controls.
- For precise control, pass an explicit list of \`actions\` and inspect the returned screenshots and state before continuing.
- Drive the desktop from what you see and verify each meaningful change. Do not stop to ask for confirmation at every step when the user's goal is clear.
- If an application is missing, blocked by a login or permission prompt, or cannot reach the requested state, report the specific blocker instead of guessing.

## Response

When the desktop work finishes, always reply in chat with a concise summary of what you did: the applications opened, the actions taken, the files or state changed, and any blockers or next steps.
`;
