import React from "react";
import { IconFile } from "../Icons";
import { baseName } from "./toolPresentation";

interface FileChipProps {
  path: string;
  onOpenFile: (path: string) => void;
}

/** A file path shown as a link. Clicking reveals the file in Finder. */
export const FileChip: React.FC<FileChipProps> = ({ path, onOpenFile }) => (
  <button
    type="button"
    className="file-chip"
    title={path}
    onClick={(event) => {
      // Keep the click from toggling a surrounding disclosure or following a surrounding link.
      event.preventDefault();
      event.stopPropagation();
      onOpenFile(path);
    }}
  >
    <IconFile size={12} />
    <span className="file-chip-name">{baseName(path)}</span>
  </button>
);
