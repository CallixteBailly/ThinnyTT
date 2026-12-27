/** Note left in the transcript of a session the first time its agent is given the tools. */
export const COMPUTER_USE_NOTE = "Computer Use: the agent was given the ThinnyTT computer tools (mcp__thinnytt).";

/**
 * The order, preceded by what the agent needs to decide on its own to use the Computer Use
 * tools. Short: the MCP server describes each tool when the agent connects. A scheduled task is
 * told in addition that the web goes through Computer Use only.
 */
export function buildComputerUseBrief(order: string, options: { scheduled?: boolean; browserDenied?: boolean } = {}): string {
  const lines = [
    "[ThinnyTT Computer Use]",
    "Computer Use is on: you have the `computer_*` tools of the `thinnytt` MCP server to act on this Mac yourself.",
    "Use them whenever the order needs an application, a window or a web page, without being asked to:",
    "- `computer_open_app`, `computer_open_url`: open the application or the page.",
    "- `computer_guide`: show where a thing is with a mark on the screen, without acting; use it",
    "  whenever the owner asks to be shown, instead of clicking for them.",
    "- `computer_find_elements`, `computer_read_ui`: read what is on screen. `computer_screenshot` returns the",
    "  path of a PNG: read that file as an image to see it.",
    "- `computer_click_element`, `computer_click`, `computer_type`, `computer_key`, `computer_scroll`,",
    "  `computer_batch`: act.",
    "- If these tools are not in your list, search your tools for `computer_` first: some agents keep the tools",
    "  of an MCP server until they are asked for.",
    "Every call is shown to the user live. When one fails for a missing macOS permission, say so instead of",
    "retrying. Report what you did with them in your answer.",
  ];
  if (options.scheduled) {
    lines.push(
      "This order comes from a scheduled task: nobody is at the keyboard, so decide on your own and report.",
      "For anything on the web, use only the `computer_*` tools. They act on the user's own Chrome, with their",
      "open tabs and signed-in sessions.",
      // Only an agent whose tools ThinnyTT can take away is told they are gone; another is told to leave them.
      ...(options.browserDenied === false
        ? [
          "Do not use browser MCP servers (chrome-devtools, Playwright, Puppeteer), even where your list",
          "shows them: they would open a Chrome without the user's sessions.",
        ]
        : ["Browser MCP servers (chrome-devtools, Playwright, Puppeteer) are not", "available to you."]),
      "Never launch or script another browser from the shell: it would open a Chrome without",
      "the user's sessions.",
    );
  }
  lines.push("[/ThinnyTT Computer Use]", "", order);
  return lines.join("\n");
}
