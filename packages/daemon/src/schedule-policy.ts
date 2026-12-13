/**
 * How a scheduled task reaches the web: through the Computer Use tools, in the Chrome of the user with
 * their open tabs and signed-in sessions. Never through a server that would open a browser of its own,
 * where nothing is signed in.
 */

/**
 * Browser MCP servers refused to the agent of a scheduled task, as the command line of Claude names
 * them: one entry denies the whole server. A server unknown here is kept away by the brief only.
 */
export const SCHEDULE_DENIED_TOOLS: readonly string[] = [
  "mcp__chrome-devtools",
  "mcp__playwright",
  "mcp__puppeteer",
  "mcp__browserbase",
  "mcp__browser-use",
];

/** Transcript note of a scheduled task whose agent got no Computer Use tools: the refusal stays anyway. */
export const SCHEDULED_BROWSER_NOTE =
  "Scheduled task: the browser MCP servers (chrome-devtools, Playwright, Puppeteer) stay refused to its agent, " +
  "so the web goes through Computer Use only. Computer Use is off in the settings: this task cannot act on " +
  "the screen or in a browser until it is back on.";
