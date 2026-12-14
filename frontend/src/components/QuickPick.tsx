import { useEffect, useMemo, useRef, useState } from "react";
import { formatShortcutLabel } from "../utils/platform";

export interface QuickPickItem {
  id: string;
  label: string;
  detail?: string;
  run: () => void;
}

interface QuickPickProps {
  items: QuickPickItem[];
  placeholder: string;
  onClose: () => void;
}

// Lightweight fuzzy subsequence score; higher is better.
function fuzzyScore(query: string, text: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let queryIndex = 0;
  let score = 0;
  let previous = -2;
  for (let i = 0; i < t.length && queryIndex < q.length; i += 1) {
    if (t[i] === q[queryIndex]) {
      if (i === previous + 1) score += 3;
      if (i === 0) score += 2;
      score += 1;
      previous = i;
      queryIndex += 1;
    }
  }
  if (queryIndex < q.length) return null;
  return score;
}

export default function QuickPick({ items, placeholder, onClose }: QuickPickProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const scored: { item: QuickPickItem; score: number }[] = [];
    for (const item of items) {
      const score = fuzzyScore(query, item.label);
      if (score !== null) scored.push({ item, score });
    }
    if (query) {
      scored.sort(
        (a, b) => b.score - a.score || a.item.label.length - b.item.label.length
      );
    }
    return scored.map((entry) => entry.item);
  }, [items, query]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  const run = (index: number) => {
    const item = filtered[index];
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, filtered.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="quickpick-backdrop" onMouseDown={onClose}>
      <div className="quickpick" onMouseDown={(event) => event.stopPropagation()}>
        <input
          ref={inputRef}
          className="quickpick-input"
          value={query}
          placeholder={placeholder}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="quickpick-list" role="listbox">
          {filtered.length === 0 && <div className="quickpick-empty">No matching results</div>}
          {filtered.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`quickpick-item${index === active ? " active" : ""}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => run(index)}
            >
              <span className="quickpick-label">{item.label}</span>
              {item.detail && (
                <span className="quickpick-detail">{formatShortcutLabel(item.detail)}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
