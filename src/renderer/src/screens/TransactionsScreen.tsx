import { useEffect, useMemo, useState } from "react";
import {
  TX_COLUMNS,
  TX_EDITABLE,
  type CustomColumn,
  type Labels,
  type TxChanges,
  type TxRow,
} from "@shared/types";
import { LOCK_DAYS, canDelete } from "@shared/rules";
import { fmtDate, formatPaise, parseAmount, parseDate } from "@shared/format";
import DataGrid, { type GridCol } from "@/components/DataGrid";
import NameDialog from "@/components/NameDialog";
import AskDialog from "@/components/AskDialog";
import CorrectDialog from "@/components/CorrectDialog";
import HistoryDialog from "@/components/HistoryDialog";
import Icon from "@/components/Icon";
import { useUndoImport } from "@/lib/useUndoImport";
import { Toast, useToast } from "@/components/Toast";
import { useConfirmFlow } from "@/lib/useConfirmFlow";
import { useGridData } from "@/lib/useGridData";
import TxImportDialog from "./TxImportDialog";

const W: Record<string, number> = {
  reference_no: 140,
  entry_date: 118,
  payee: 220,
  bank: 160,
  branch: 140,
  account_no: 150,
  ifsc: 115,
  amount_paise: 130,
  utr: 160,
  notes: 210,
  report_count: 112,
};
/** Short example inside the filter box. Full help is in TIP (shown on hover). */
const HINT: Record<string, string> = {
  entry_date: "e.g. 2026-04",
  amount_paise: "e.g. >5000",
  report_count: "e.g. 0",
};
const TIP: Record<string, string> = {
  entry_date:
    "2026-04 = one month, 2026 = one year\n>01/04/2026 = after a date, <01/04/2026 = before\n01/04/2026..30/04/2026 = between two dates",
  amount_paise:
    "5000 = exact amount\n>5000 = more than, <5000 = less than\n100..500 = between two amounts",
  report_count: "0 = no report yet\n>0 = has a report\n2 = in exactly 2 reports",
};
/** How spare width is shared on wide screens. Other columns keep their width. */
const GROW: Record<string, number> = {
  payee: 2,
  bank: 1.5,
  branch: 1,
  notes: 1,
};
const ALWAYS = ["payee", "amount_paise"];

export default function TransactionsScreen({
  labels,
  masterName,
  refreshKey,
  mode = "tab",
  onAddToList,
  onChanged,
  onMasterChanged,
  onBusyChange,
}: {
  labels: Labels;
  masterName?: string;
  refreshKey: number;
  mode?: "tab" | "picker";
  onAddToList: (uids: string[]) => void | Promise<void>;
  onChanged?: () => void;
  onMasterChanged?: () => void;
  onBusyChange?: (busy: boolean) => void; // an import is open
}) {
  const picker = mode === "picker";
  const [custom, setCustom] = useState<CustomColumn[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [colsOpen, setColsOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [nameDlg, setNameDlg] = useState(false);
  const [delRow, setDelRow] = useState<TxRow | null>(null);
  const [fixRow, setFixRow] = useState<TxRow | null>(null);
  const [histRow, setHistRow] = useState<TxRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => {
    onBusyChange?.(importOpen);
  }, [importOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const { toast, show, hide } = useToast();
  const { withConfirm, element } = useConfirmFlow();
  const g = useGridData((q) => window.api.transactions.list(q), {}, refreshKey);
  const [impMenu, setImpMenu] = useState(false);
  const undo = useUndoImport({
    refreshKey,
    accountsName: masterName ?? "Accounts",
    onUndone: () => {
      onChanged?.();
      onMasterChanged?.();
    },
    toast: show,
  });
  // total of the ticked rows (only rows already loaded can be ticked)
  const selSum = useMemo(
    () =>
      g.rows.reduce(
        (s, r) => (selected.has(r.uid) ? s + r.amount_paise : s),
        0,
      ),
    [g.rows, selected],
  );

  const loadCustom = () =>
    window.api.customColumns.list("transaction").then(setCustom);

  useEffect(() => {
    loadCustom();
  }, [refreshKey]);

  useEffect(() => {
    window.api.prefs.get("tx_columns").then((s) => {
      try {
        const a = s ? JSON.parse(s) : [];
        if (Array.isArray(a)) setHidden(a.map(String));
      } catch {
        /* ignore */
      }
    });
  }, []);

  useEffect(() => {
    setSelected(new Set());
  }, [g.q, g.filters, g.sort]); // a selection never survives a different view

  const all: GridCol[] = useMemo(
    () => [
      ...TX_COLUMNS.map((k) => ({
        key: k,
        label: labels[k],
        w: W[k],
        align: k === "amount_paise" ? ("right" as const) : undefined,
        editable: !picker && TX_EDITABLE.includes(k),
        hint: HINT[k],
        tip: TIP[k],
        grow: GROW[k],
      })),
      ...custom.map((c) => ({
        key: c.key,
        label: c.label,
        w: 150,
        editable: !picker,
      })),
      {
        key: "report_count",
        label: "Reports",
        w: W.report_count,
        align: "right" as const,
        hint: HINT.report_count,
        tip: TIP.report_count,
      },
    ],
    [labels, custom, picker],
  );
  const cols = all.filter(
    (c) => ALWAYS.includes(c.key) || !hidden.includes(c.key),
  );

  function saveHidden(next: string[]) {
    setHidden(next);
    window.api.prefs.set("tx_columns", JSON.stringify(next));
  }
  const toggleCol = (k: string) =>
    saveHidden(
      hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k],
    );

  const text = (r: TxRow, c: GridCol) => {
    if (c.key.startsWith("x_")) return JSON.parse(r.extra || "{}")[c.key] ?? "";
    if (c.key === "amount_paise") return formatPaise(r.amount_paise);
    if (c.key === "entry_date") return fmtDate(r.entry_date);
    if (c.key === "report_count")
      return r.report_count ? String(r.report_count) : "";
    return String((r as any)[c.key] ?? "");
  };

  async function commit(
    r: TxRow,
    c: GridCol,
    value: string,
  ): Promise<string | null> {
    let changes: TxChanges;
    let amountPaise = r.amount_paise;
    if (c.key.startsWith("x_")) changes = { extra: { [c.key]: value } };
    else if (c.key === "amount_paise") {
      const a = parseAmount(value);
      if (!a.ok) {
        show("Amount is not valid", { tone: "error" });
        return null;
      }
      amountPaise = a.paise ?? 0;
      changes = { amount_paise: amountPaise };
    } else if (c.key === "entry_date") {
      const d = parseDate(value);
      if (!d) {
        show("Date is not valid (use dd/mm/yyyy)", { tone: "error" });
        return null;
      }
      changes = { entry_date: d };
    } else changes = { [c.key]: value } as TxChanges;
    const res = await withConfirm(
      (conf) => window.api.transactions.update(r.uid, changes, conf),
      { payee: r.payee, amountPaise },
    );
    if (!res) return null;
    if (!res.ok) {
      show(res.error ?? "Could not save", { tone: "error" });
      return null;
    }
    g.patch((x) => x.uid === r.uid, res.data!);
    onChanged?.();
    return text(res.data!, c);
  }

  async function doCorrect(
    r: TxRow,
    changes: Pick<TxChanges, "amount_paise" | "entry_date" | "reference_no">,
    auth: { password?: string; reason?: string },
  ): Promise<boolean | string> {
    const res = await withConfirm(
      (conf) => window.api.transactions.correct(r.uid, changes, conf, auth),
      { payee: r.payee, amountPaise: changes.amount_paise ?? r.amount_paise },
    );
    if (!res) return false; // cancelled at a confirmation: dialog stays open
    if (!res.ok) return res.error ?? "Could not save";
    g.patch((x) => x.uid === r.uid, res.data!);
    onChanged?.();
    show("Transaction corrected");
    return true;
  }

  async function doDelete() {
    const r = delRow!;
    setDelRow(null);
    const res = await window.api.transactions.remove(r.uid);
    if (!res.ok)
      return show(res.error ?? "Could not delete", { tone: "error" });
    g.drop((x) => x.uid === r.uid);
    onChanged?.();
    show("Transaction deleted");
  }

  async function exportXlsx() {
    const r = await window.api.transactions.exportXlsx(g.query());
    if (r.ok) show(`Exported ${r.data!.rows.toLocaleString("en-IN")} rows`);
    else if (r.error !== "Cancelled")
      show(r.error ?? "Export failed", { tone: "error" });
  }

  const addSelected = async () => {
    await onAddToList([...selected]);
    setSelected(new Set());
  };

  if (importOpen)
    return (
      <TxImportDialog
        labels={labels}
        masterName={masterName}
        onClose={(changed) => {
          setImportOpen(false);
          if (changed) {
            onChanged?.();
            onMasterChanged?.();
          }
        }}
      />
    );

  return (
    <>
      <div className="toolbar tb-grid">
        {!picker && <h2>Transactions</h2>}
        <input
          type="search"
          className="search"
          placeholder="Search all columns…"
          value={g.q}
          onChange={(e) => g.setQ(e.target.value)}
        />
        <span className="stat">
          <b>{g.total.toLocaleString("en-IN")}</b> transactions · total{" "}
          <b>₹{formatPaise(g.sumPaise)}</b>
          {g.hasFilters ? " (filtered)" : ""}
        </span>
        <div style={{ position: "relative" }}>
          <button
            aria-haspopup="true"
            aria-expanded={colsOpen}
            onClick={() => setColsOpen((o) => !o)}
          >
            Columns <Icon name="down" className="ic-inline" />
          </button>
          {colsOpen && (
            <>
              <div className="popback" onClick={() => setColsOpen(false)} />
              <div className="popover">
                {all
                  .filter((c) => !ALWAYS.includes(c.key))
                  .map((c) => (
                    <label key={c.key}>
                      <input
                        type="checkbox"
                        checked={!hidden.includes(c.key)}
                        onChange={() => toggleCol(c.key)}
                      />
                      {c.label}
                    </label>
                  ))}
                <button className="small" onClick={() => saveHidden([])}>
                  Show all
                </button>
              </div>
            </>
          )}
        </div>
        {g.hasFilters && (
          <button className="ghost small" onClick={g.clearFilters}>
            Clear filters
          </button>
        )}
        <span className="grow" />

        {!picker && (
          <div className="splitbtn">
            <button className="tonal" onClick={() => setImportOpen(true)}>
              <Icon name="import" />
              Import Excel
            </button>
            <button
              className="tonal caret"
              title="More import options"
              aria-label="More import options"
              aria-haspopup="menu"
              aria-expanded={impMenu}
              onClick={() => setImpMenu((o) => !o)}
            >
              <Icon name="down" />
            </button>
            {impMenu && (
              <>
                <div className="popback" onClick={() => setImpMenu(false)} />
                <div className="popover" role="menu">
                  <button
                    className="ghost menu-item"
                    role="menuitem"
                    disabled={!undo.info || undo.busy}
                    onClick={() => {
                      setImpMenu(false);
                      undo.ask();
                    }}
                  >
                    <span>
                      <Icon name="undo" className="ic-inline" /> Undo last
                      import…
                    </span>
                    <small className="muted">
                      {undo.info
                        ? `${undo.info.file_name} · ${undo.when(undo.info.created_at)}`
                        : "No import to undo"}
                    </small>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {!picker && (
          <button
            onClick={exportXlsx}
            title={
              g.hasFilters
                ? "Exports only the rows shown (filters are on)"
                : "Exports all transactions"
            }
          >
            <Icon name="export" />
            Export Excel{g.hasFilters ? " (filtered)" : ""}
          </button>
        )}
      </div>
      {!picker && undo.strip}

      <DataGrid<TxRow>
        cols={cols}
        rows={g.rows}
        total={g.total}
        rowKey={(r) => r.uid}
        getText={text}
        onCommit={picker ? undefined : commit}
        sort={g.sort}
        onSort={g.toggleSort}
        filters={g.filters}
        onFilter={g.setFilter}
        onNeedMore={g.loadMore}
        selected={selected}
        onSelect={setSelected}
        actionsW={picker ? 0 : 96}
        actions={
          picker
            ? undefined
            : (r) => (
                <>
                  <button
                    className="ghost"
                    title="History"
                    onClick={() => setHistRow(r)}
                  >
                    <Icon name="history" />
                  </button>
                  <button
                    className="ghost"
                    title="Correct amount, date or reference"
                    onClick={() => setFixRow(r)}
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    className="ghost danger"
                    disabled={!canDelete(r.created_at)}
                    title={
                      canDelete(r.created_at)
                        ? "Delete"
                        : `Locked: older than ${LOCK_DAYS} days`
                    }
                    onClick={() => setDelRow(r)}
                  >
                    <Icon name="delete" />
                  </button>
                </>
              )
        }
        headerExtra={
          picker ? undefined : (
            <button
              className="ghost icon small"
              title="Add custom column"
              onClick={() => setNameDlg(true)}
            >
              <Icon name="add" />
            </button>
          )
        }
        empty={
          g.loading
            ? "Loading…"
            : g.hasFilters
              ? "No transactions match these filters"
              : "No transactions yet. Add some on the Entry screen."
        }
      />
      <div className={`gridfoot${selected.size ? " has-sel" : ""}`}>
        {selected.size ? (
          <>
            <span className="grow">
              <b>{selected.size.toLocaleString("en-IN")}</b> selected · ₹
              <b>{formatPaise(selSum)}</b>
            </span>
            <button
              className="ghost small"
              onClick={() => setSelected(new Set())}
            >
              Clear selection
            </button>
            <button className="primary" onClick={addSelected}>
              {picker ? "Add to list" : "Add to report list"}
            </button>
          </>
        ) : (
          <span
            className="grow"
            title={
              picker
                ? undefined
                : `${labels.payee}, bank, branch, account no and IFSC are changed in ${masterName ?? "the accounts tab"}`
            }
          >
            Tick rows to add them to a report
            {picker
              ? ""
              : ` · double-click ${labels.utr}, ${labels.notes} or your own columns to edit · use ✎ to correct ${labels.amount_paise}, ${labels.entry_date} or ${labels.reference_no}`}
          </span>
        )}
      </div>

      {nameDlg && (
        <NameDialog
          title="New column"
          initial=""
          onClose={() => setNameDlg(false)}
          onSubmit={async (n) => {
            const r = await window.api.customColumns.add("transaction", n);
            if (!r.ok) return r.error ?? "Failed";
            await loadCustom();
            return null;
          }}
        />
      )}

      {histRow && (
        <HistoryDialog
          kind="transactions"
          id={histRow.uid}
          createdAt={histRow.created_at}
          summary={
            <>
              <strong>{histRow.payee}</strong> · ₹
              {formatPaise(histRow.amount_paise)} ·{" "}
              {fmtDate(histRow.entry_date)}
            </>
          }
          labels={labels}
          onClose={() => setHistRow(null)}
        />
      )}

      {fixRow && (
        <CorrectDialog
          title="Correct this transaction"
          noun="transaction"
          subject={<strong>{fixRow.payee}</strong>}
          createdAt={fixRow.created_at}
          fields={[
            {
              key: "amount_paise",
              label: labels.amount_paise,
              value: fixRow.amount_paise,
              text: formatPaise(fixRow.amount_paise),
              was: `₹${formatPaise(fixRow.amount_paise)}`,
              parse: (t) => {
                const a = parseAmount(t);
                return a.ok
                  ? { value: a.paise ?? 0 }
                  : { error: `${labels.amount_paise} is not valid` };
              },
            },
            {
              key: "entry_date",
              label: labels.entry_date,
              value: fixRow.entry_date,
              text: fmtDate(fixRow.entry_date),
              was: fmtDate(fixRow.entry_date),
              parse: (t) => {
                const d = parseDate(t);
                return d
                  ? { value: d }
                  : {
                      error: `${labels.entry_date} is not valid (use dd/mm/yyyy)`,
                    };
              },
            },
            {
              key: "reference_no",
              label: labels.reference_no,
              value: fixRow.reference_no,
              text: fixRow.reference_no,
              was: fixRow.reference_no || "blank",
              maxLength: 100,
            },
          ]}
          onClose={() => setFixRow(null)}
          onSubmit={(ch, auth) =>
            doCorrect(fixRow, ch as Parameters<typeof doCorrect>[1], auth)
          }
        />
      )}

      {delRow && (
        <AskDialog
          title="Delete this transaction?"
          danger
          confirmLabel="Delete"
          onResult={(ok) => (ok ? doDelete() : setDelRow(null))}
        >
          <p>
            <strong>{delRow.payee}</strong> · ₹
            {formatPaise(delRow.amount_paise)} · {fmtDate(delRow.entry_date)}
          </p>
          <p className="muted">
            Deleting is only possible within {LOCK_DAYS} days of creation. It is
            removed from the report list too.
          </p>
        </AskDialog>
      )}

      {element}
      {undo.dialog}
      <Toast t={toast} onClose={hide} />
    </>
  );
}
