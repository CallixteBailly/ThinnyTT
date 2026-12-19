import type { ActionStatus, ProjectAction } from "@thinnytt/shared";

/** The actions of one column, by place. */
export function columnOf(actions: readonly ProjectAction[], status: ActionStatus): ProjectAction[] {
  return actions.filter((action) => action.status === status).sort((a, b) => a.position - b.position);
}

/** The type of the data a card carries while it is dragged. */
export const DRAG_TYPE = "application/x-thinny-action";

/** The id of the card dragged, or null when the drag is not one of the board. */
export function readDraggedAction(event: { dataTransfer: { types: readonly string[]; getData(type: string): string } }): string | null {
  if (!event.dataTransfer.types.includes(DRAG_TYPE)) return null;
  return event.dataTransfer.getData(DRAG_TYPE) || null;
}
