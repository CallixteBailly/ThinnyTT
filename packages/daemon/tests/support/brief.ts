/**
 * What the orders and transcripts of the tests hold once their specialist is set aside. Every order
 * goes to a specialist (see specialists.test.ts): the daemon puts its block before the order and a
 * note in the transcript. The tests of the other features keep reading the order as they wrote it.
 */

/** Start of the block the daemon puts before an order handed to a specialist. */
export const SPECIALIST_BLOCK_START = "[ThinnyTT specialist]\n";
/** End of that block; the order follows on the next line. */
export const SPECIALIST_BLOCK_END = "[/ThinnyTT specialist]\n\n";

/**
 * The order without the block of its specialist, when it carries one. The block sits right before
 * the order, so under the memo of Computer Use when there is one.
 */
export function withoutSpecialist(prompt: string): string {
  const start = prompt.indexOf(SPECIALIST_BLOCK_START);
  if (start < 0) return prompt;
  const end = prompt.indexOf(SPECIALIST_BLOCK_END, start);
  if (end < 0) return prompt;
  return prompt.slice(0, start) + prompt.slice(end + SPECIALIST_BLOCK_END.length);
}

/** True for the note the daemon leaves when an order hands a session over to a specialist. */
export function isSpecialistNote(role: string, content: string): boolean {
  if (role !== "system") return false;
  return (
    content.startsWith("Specialist written for this line of work and invoked: ") ||
    content.startsWith("Specialist invoked: ")
  );
}

/** The messages of a transcript without the notes of the specialists. */
export function withoutSpecialistNotes<T extends { role: string; content: string }>(messages: readonly T[]): T[] {
  return messages.filter((message) => !isSpecialistNote(message.role, message.content));
}
