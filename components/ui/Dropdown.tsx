"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface DropdownOption {
  value: string;
  label: string;
}

interface DropdownProps {
  options: DropdownOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
}

function scoreOptionMatch(label: string, query: string): number {
  const lowerLabel = label.toLowerCase();
  const lowerQuery = query.toLowerCase().trim();
  if (!lowerQuery) return 0;

  if (lowerLabel === lowerQuery) return 400;
  if (lowerLabel.startsWith(lowerQuery)) return 300;

  const words = lowerLabel.split(/[\s()\-_/]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(lowerQuery))) return 200;

  if (lowerLabel.includes(lowerQuery)) return 100;

  const tokens = lowerQuery.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => lowerLabel.includes(t))) {
    return 50;
  }

  return -1;
}

export function Dropdown({
  options,
  value,
  onChange,
  placeholder = "Select…",
  label,
  disabled = false,
  className = "",
  searchable = false,
  searchPlaceholder = "Search…",
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((o) => o.value === value);

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim();
    if (!searchable || !trimmed) return options;
    return options
      .map((option, index) => ({
        option,
        index,
        score: scoreOptionMatch(option.label, trimmed),
      }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((item) => item.option);
  }, [options, query, searchable]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHighlightedIndex(0);
      return;
    }
    if (searchable) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open, searchable]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selectOption = (optionValue: string) => {
    onChange(optionValue);
    setOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length ? (prev + 1) % filteredOptions.length : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length
          ? (prev - 1 + filteredOptions.length) % filteredOptions.length
          : 0
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filteredOptions[highlightedIndex] ?? filteredOptions[0];
      if (target) {
        selectOption(target.value);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className={`relative ${className}`} ref={ref}>
      {label && (
        <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-500">
          {label}
        </label>
      )}
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-surface-border bg-surface-overlay px-4 py-3 text-left text-sm text-zinc-100 transition hover:border-zinc-600 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={selected ? "text-zinc-100" : "text-zinc-500"}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-zinc-400 transition ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-xl border border-surface-border bg-surface-overlay shadow-xl animate-fade-in">
          {searchable && (
            <div className="border-b border-surface-border p-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-zinc-500" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="w-full rounded-lg border border-surface-border bg-surface py-2 pl-8 pr-8 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-accent"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 rounded p-0.5 text-zinc-500 transition hover:text-zinc-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          <ul role="listbox" className="max-h-60 overflow-auto py-1">
            {filteredOptions.length === 0 ? (
              <li className="px-4 py-3 text-center text-xs text-zinc-500">
                No matching options
              </li>
            ) : (
              filteredOptions.map((option, index) => {
                const isSelected = option.value === value;
                const isHighlighted = searchable && index === highlightedIndex;
                return (
                  <li key={option.value} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onClick={() => selectOption(option.value)}
                      className={`w-full px-4 py-2.5 text-left text-sm transition hover:bg-white/5 ${
                        isSelected
                          ? "bg-accent/10 text-accent"
                          : isHighlighted
                            ? "bg-white/5 text-zinc-100"
                            : "text-zinc-300"
                      }`}
                    >
                      {option.label}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
