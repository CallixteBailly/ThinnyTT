import React, { useRef } from "react";

export interface SectionTabsProps<T extends string> {
  sections: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  /** Names the row for assistive technology. */
  label: string;
}

/**
 * The sections of a tab of a project: a second row of tabs, quiet, closed by a hairline and kept
 * under the hand while the tab scrolls. The arrows walk the sections and open the one they land on.
 */
export const SectionTabs = <T extends string,>({ sections, value, onChange, label }: SectionTabsProps<T>) => {
  const row = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = sections.findIndex((section) => section.id === value);
    const next = (index + step + sections.length) % sections.length;
    const section = sections[next];
    if (!section) return;
    onChange(section.id);
    row.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  };

  return (
    <div ref={row} className="ptabs" role="group" aria-label={label} onKeyDown={onKeyDown}>
      {sections.map((section) => (
        <button
          key={section.id}
          type="button"
          className={`ptab${value === section.id ? " is-on" : ""}`}
          aria-pressed={value === section.id}
          onClick={() => onChange(section.id)}
        >
          {section.label}
        </button>
      ))}
    </div>
  );
};
