/**
 * The mark that opens a line other than the first: the separator of the console. A title or an
 * item of a list is a block of its own, and a text read on one line keeps what separated it
 * from the block before, so that two sentences never read as one.
 */
function openerOnLaterLine(_mark: string, at: number, whole: string): string {
  return whole.slice(0, at).includes("\n") ? "· " : "";
}

/**
 * The words of a text written in Markdown, for the places that draw one plain line: the journal
 * of the activity, the quick view of the Slime, a title of the catalogue. The marks of the
 * language go (bold, italics, underscores, strikethrough, code, titles, quotes, lists, tables,
 * the brackets of a link) and the emoji with them. What stays is what a reader would have read.
 */
export function stripMarkdown(text: string): string {
  // A text absent at runtime (a field empty in a record read from the base) is an empty line.
  if (!text) return "";
  return (
    text
      // Fences of a block of code, and the backticks of a span of code
      .replace(/```[a-z0-9_-]*[ \t]*\r?\n?/gi, "")
      .replace(/```/g, "")
      .replace(/`([^`\n]*)`/g, "$1")
      // An image keeps what it says about itself, a link keeps its words
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(\*|_)(?=\S)([^*_\n]+?)(?<=\S)\1/g, "$2")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
      // The marks that open a line. The title of a section is a block that another block
      // follows: it is separated on its two sides.
      .replace(
        /^[ \t]{0,3}#{1,6}[ \t]+([^\n]*?)[ \t]*(\r?)$/gm,
        (_marks: string, title: string, cr: string, at: number, whole: string) =>
          `${openerOnLaterLine(_marks, at, whole)}${title} ·${cr}`,
      )
      .replace(/^[ \t]{0,3}[-*+][ \t]+/gm, openerOnLaterLine)
      .replace(/^[ \t]{0,3}>\s?/gm, openerOnLaterLine)
      .replace(/^([ \t]{0,3})(\d+)\.[ \t]+/gm, "$1$2. ")
      // A table: the rule between head and body goes. A row is a line that begins and ends with
      // a bar: there, the edge bars go and one between two cells becomes a space. A bar inside
      // a sentence that is not a row is a bar.
      .replace(/^[ \t]{0,3}\|?[ \t]*:?-{3,}[-: \t|]*\|?[ \t]*$/gm, "")
      .replace(/^[ \t]*\|.*\|[ \t]*$/gm, (row) => row.replace(/[ \t]*\|[ \t]*/g, " ").trim())
      // A rule of the page, a bare mark left on its own: three marks or more, the same one
      .replace(/^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+$/gm, "")
  );
}

/**
 * One plain line from a text that may carry Markdown and emoji: the Markdown is stripped, the
 * emoji removed, the line breaks and the runs of spaces become one space. What separated two
 * blocks (the mark of a title or of an item, an empty line) stays between them as a separator,
 * one at the most, and none at the ends.
 */
export function plainExcerpt(text: string): string {
  return stripMarkdown(text)
    // A link cut before its end, as the title a session kept short can be: on a text of one line,
    // its words stay and the address that was cut goes
    .replace(/\[([^\]\n]*)\]\([^)\n]*$/g, "$1")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0F]+/gu, " ")
    // An empty line separates two blocks as a mark does
    .replace(/[ \t]*\r?\n[ \t\r\n]*\r?\n[ \t]*/g, " · ")
    .replace(/\s+/g, " ")
    .replace(/(?:· ?)+/g, "· ")
    .trim()
    .replace(/^· | ·$/g, "");
}
