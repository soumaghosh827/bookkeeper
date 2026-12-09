import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import GridCell from "./GridCell";
import Icon from "./Icon";
import { rowHeight } from "@/lib/theme";

export interface GridCol {
  key: string;
  label: string;
  w: number;
  align?: "right";
  editable?: boolean;
  hint?: string;
  /** Full filter help shown on hover over the filter box (the hint is only a short example). */
  tip?: string;
  /** Share of the spare width on wide screens. If no column sets it, the last column takes it all. */
  grow?: number;
}
const SEL_W = 38;

/** Virtualized, server-driven grid: header sort, per-column filters, inline editing, optional row selection. */
export default function DataGrid<T>(p: {
  cols: GridCol[];
  rows: T[];
  total: number;
  rowKey: (r: T) => string;
  getText: (r: T, c: GridCol) => string;
  onCommit?: (r: T, c: GridCol, text: string) => Promise<string | null>;
  sort: { key: string; dir: "asc" | "desc" } | null | undefined;
  onSort: (key: string) => void;
  filters: Record<string, string>;
  onFilter: (key: string, v: string) => void;
  onNeedMore: () => void;
  selected?: Set<string>;
  onSelect?: (s: Set<string>) => void;
  actions?: (r: T) => ReactNode;
  actionsW?: number;
  headerExtra?: ReactNode;
  rowClass?: (r: T) => string;
  empty?: string;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  // soft fade when rows first arrive (empty to filled), not on tab switches or filtering
  const [fresh, setFresh] = useState(false);
  const prevLen = useRef(p.rows.length);
  useEffect(() => {
    if (prevLen.current === 0 && p.rows.length > 0) setFresh(true);
    prevLen.current = p.rows.length;
  }, [p.rows.length]);
  // rows that were not in the list before (filter, sort, reload) fade in instead of popping in
  const seenKeys = useRef<Set<string>>(new Set());
  const [entering, setEntering] = useState<Set<string>>(new Set());
  useLayoutEffect(() => {
    const now = new Set(p.rows.map(p.rowKey));
    const before = seenKeys.current;
    seenKeys.current = now;
    if (before.size === 0 || now.size === 0) {
      setEntering(new Set()); // the first load has its own fade
      return;
    }
    const added = new Set<string>();
    for (const k of now) if (!before.has(k)) added.add(k);
    setEntering(added);
  }, [p.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const head = useRef<HTMLDivElement>(null);
  const last = useRef(-1);
  const rowH = rowHeight();
  const selectable = !!p.onSelect;
  const actW = p.actions || p.headerExtra ? (p.actionsW ?? 44) : 0;
  const anyGrow = p.cols.some((c) => c.grow);
  const tpl =
    (selectable ? `${SEL_W}px ` : "") +
    p.cols
      .map((c, i) =>
        anyGrow
          ? c.grow
            ? `minmax(${c.w}px, ${c.grow}fr)`
            : `${c.w}px`
          : i === p.cols.length - 1
            ? `minmax(${c.w}px, 1fr)`
            : `${c.w}px`,
      )
      .join(" ") +
    (actW ? ` ${actW}px` : "");
  const minWidth =
    (selectable ? SEL_W : 0) + p.cols.reduce((n, c) => n + c.w, 0) + actW;
  const width = `max(${minWidth}px, 100%)`;

  const v = useVirtualizer({
    count: p.rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => rowH,
    overscan: 12,
  });
  const items = v.getVirtualItems();
  const lastIdx = items.length ? items[items.length - 1].index : -1;
  const needMore =
    lastIdx >= 0 && lastIdx >= p.rows.length - 20 && p.rows.length < p.total;
  const more = useRef(p.onNeedMore);
  more.current = p.onNeedMore;
  useEffect(() => {
    if (needMore) more.current();
  }, [needMore, p.rows.length]);

  const sel = p.selected ?? new Set<string>();
  const allOn = p.rows.length > 0 && p.rows.every((r) => sel.has(p.rowKey(r)));
  function toggle(i: number, shift: boolean) {
    const next = new Set(sel);
    const keys =
      shift && last.current >= 0
        ? p.rows
            .slice(Math.min(last.current, i), Math.max(last.current, i) + 1)
            .map(p.rowKey)
        : [p.rowKey(p.rows[i])];
    const on = !sel.has(p.rowKey(p.rows[i]));
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
    last.current = i;
    p.onSelect!(next);
  }

  return (
    <div className="dg">
      <div className="dg-head" ref={head}>
        <div className="dg-headwrap" style={{ width }}>
          <div className="dg-row" style={{ gridTemplateColumns: tpl }}>
            {selectable && (
              <div className="dg-chk">
                <input
                  type="checkbox"
                  aria-label="Select all loaded rows"
                  checked={allOn}
                  onChange={() =>
                    p.onSelect!(
                      allOn ? new Set() : new Set(p.rows.map(p.rowKey)),
                    )
                  }
                />
              </div>
            )}
            {p.cols.map((c) => (
              <button
                key={c.key}
                className={`dg-th${c.align === "right" ? " r" : ""}${p.sort?.key === c.key ? " on" : ""}`}
                title={`Sort by ${c.label}`}
                onClick={() => p.onSort(c.key)}
              >
                <span>{c.label}</span>
                {p.sort?.key === c.key && (
                  <span className="ind">
                    <Icon name={p.sort.dir === "asc" ? "up" : "down"} />
                  </span>
                )}
              </button>
            ))}
            {actW > 0 && <div className="dg-act">{p.headerExtra}</div>}
          </div>
          <div
            className="dg-row dg-filters"
            style={{ gridTemplateColumns: tpl }}
          >
            {selectable && (
              <div className="dg-fl-all">
                {p.cols.some((c) => (p.filters[c.key] ?? "") !== "") && (
                  <button
                    type="button"
                    className="ghost dg-fl-clear-all"
                    title="Clear all column filters"
                    aria-label="Clear all column filters"
                    onClick={() =>
                      p.cols.forEach((c) => {
                        if ((p.filters[c.key] ?? "") !== "") p.onFilter(c.key, "");
                      })
                    }
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            )}
            {p.cols.map((c) => (
              <div key={c.key} className="dg-fl">
                <Icon name="search" className="dg-fl-ico" />
                <input
                  aria-label={`Filter ${c.label}`}
                  placeholder={c.hint ?? "Filter"}
                  title={c.tip}
                  value={p.filters[c.key] ?? ""}
                  onChange={(e) => p.onFilter(c.key, e.target.value)}
                />
                {(p.filters[c.key] ?? "") !== "" && (
                  <button
                    type="button"
                    className="ghost dg-fl-clear"
                    title="Clear filter"
                    aria-label={`Clear ${c.label} filter`}
                    onClick={() => p.onFilter(c.key, "")}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            ))}
            {actW > 0 && <div className="dg-act" />}
          </div>
        </div>
      </div>

      <div
        className="dg-scroll"
        ref={scroll}
        onScroll={(e) => {
          if (head.current)
            head.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
      >
        {p.rows.length === 0 && (
          <div className="dg-empty">{p.empty ?? "Nothing to show"}</div>
        )}
        <div
          className={fresh ? "dg-rows" : undefined}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setFresh(false);
          }}
          style={{ height: v.getTotalSize(), position: "relative", width }}
        >
          {items.map((vi) => {
            const r = p.rows[vi.index];
            if (!r) return null;
            const key = p.rowKey(r);
            return (
              <div
                key={key}
                className={`dg-row${sel.has(key) ? " sel" : ""}${entering.has(key) ? " dg-enter" : ""} ${p.rowClass?.(r) ?? ""}`}
                style={{
                  gridTemplateColumns: tpl,
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width,
                  transform: `translateY(${vi.start}px)`,
                }}
              >
                {selectable && (
                  <div className="dg-chk">
                    <input
                      type="checkbox"
                      aria-label="Select row"
                      checked={sel.has(key)}
                      onChange={() => {}}
                      onClick={(e) => toggle(vi.index, e.shiftKey)}
                    />
                  </div>
                )}
                {p.cols.map((c) => (
                  <GridCell
                    key={c.key}
                    ri={vi.index}
                    colKey={c.key}
                    initial={p.getText(r, c)}
                    right={c.align === "right"}
                    editable={!!c.editable}
                    onCommit={
                      p.onCommit ? (t) => p.onCommit!(r, c, t) : undefined
                    }
                  />
                ))}
                {actW > 0 && <div className="dg-act">{p.actions?.(r)}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
