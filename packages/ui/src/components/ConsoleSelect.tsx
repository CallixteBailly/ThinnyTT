import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface ConsoleSelectOption {
  value: string;
  label: string;
  hint?: string;
  /** A mark at the left of the name, in the trigger and in the menu: the logo of a provider. */
  leading?: ReactNode;
}

export interface ConsoleSelectProps {
  id?: string;
  value: string;
  options: readonly ConsoleSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  disabled?: boolean;
  placeholder?: string;
}

export const ConsoleSelect: React.FC<ConsoleSelectProps> = ({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  disabled = false,
  placeholder = "",
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState<number>(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  // Each option has an id of its own: the trigger names the one under the pointer or the arrows.
  const optionId = (index: number) => `${listId}-${index}`;

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    if (!open) return;
    setHighlightIdx(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const commit = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (options.length > 0) {
        setHighlightIdx((prev) => (prev + 1) % options.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (options.length > 0) {
        setHighlightIdx((prev) => (prev - 1 + options.length) % options.length);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (options[highlightIdx]) {
        commit(options[highlightIdx]!.value);
      }
    } else if (e.key === "Tab" && open) {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={`cselect ${open ? "is-open" : ""}`}>
      <button
        id={id}
        type="button"
        className="field cselect-trigger"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options[highlightIdx] ? optionId(highlightIdx) : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
      >
        <span className={`cselect-label${selectedOption?.leading ? " has-leading" : ""}`}>
          {selectedOption?.leading}
          {selectedOption?.leading ? (
            <span className="cselect-text">{selectedOption?.label ?? (value || placeholder)}</span>
          ) : (
            selectedOption?.label ?? (value || placeholder)
          )}
        </span>
        <span className="cselect-caret" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={listId}
          className="cselect-menu"
          role="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlightIdx;
            return (
              <button
                key={opt.value}
                id={optionId(idx)}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`cselect-option ${isSelected ? "is-sel" : ""} ${
                  isHighlighted ? "is-hi" : ""
                }`}
                onMouseEnter={() => setHighlightIdx(idx)}
                onClick={() => commit(opt.value)}
              >
                <span className={`cselect-opt-label${opt.leading ? " has-leading" : ""}`}>
                  {opt.leading}
                  {opt.leading ? <span className="cselect-text">{opt.label}</span> : opt.label}
                </span>
                {opt.hint && <span className="cselect-opt-hint">{opt.hint}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
