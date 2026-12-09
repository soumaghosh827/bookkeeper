import { useEffect, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_KEYS,
  type Account,
  type AccountInput,
  type CustomColumn,
  type Labels,
  type SearchKey,
} from "@shared/types";
import DataGrid, { type GridCol } from "@/components/DataGrid";
import NameDialog from "@/components/NameDialog";
import Icon from "@/components/Icon";
import { useUndoImport } from "@/lib/useUndoImport";
import CorrectDialog from "@/components/CorrectDialog";
import MasterMatchPanel from "@/components/MasterMatchPanel";
import HistoryDialog from "@/components/HistoryDialog";
import ImportPanel from "./ImportPanel";
import { Toast, useToast } from "@/components/Toast";
import { useConfirmFlow } from "@/lib/useConfirmFlow";
import { useGridData } from "@/lib/useGridData";
import Field from "@/components/Field";

/** Boxes that must be filled before an account can be added (the backend checks them too). */
const REQUIRED: readonly string[] = ["payee", "account_no"];

/** Whether the "New account" bar is open. App-wide (not per unit); only "1" or "0" is stored. */
const ADD_OPEN_KEY = "bk-accounts-add-open";
function readAddOpen() {
  try {
    return localStorage.getItem(ADD_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}
function saveAddOpen(open: boolean) {
  try {
    localStorage.setItem(ADD_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* storage unavailable: ignore */
  }
}

const W: Record<string, number> = {
  payee: 240,
  account_no: 170,
  bank: 190,
  branch: 160,
  ifsc: 120,
  remarks: 200,
};
/** How spare width is shared on wide screens. Account No, IFSC and custom columns keep their width. */
const GROW: Record<string, number> = {
  payee: 2,
  bank: 1.5,
  branch: 1,
  remarks: 1,
};

const blank = (): Record<string, string> => ({
  payee: "",
  account_no: "",
  bank: "",
  branch: "",
  ifsc: "",
  remarks: "",
});

const LOCKED = ACCOUNT_KEYS.filter((k) => k !== "remarks");

export default function MasterScreen({
  labels,
  title,
  refreshKey,
  onChanged,
  onTxChanged,
  undoKey,
  onBusyChange,
}: {
  labels: Labels;
  title: string;
  refreshKey: number;
  onChanged: () => void;
  onTxChanged: () => void;
  undoKey: number;
  onBusyChange?: (busy: boolean) => void; // an import is open
}) {
  const [mode, setMode] = useState<"grid" | "import">("grid");
  useEffect(() => {
    onBusyChange?.(mode === "import");
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const [oneOff, setOneOff] = useState(false);
  const [custom, setCustom] = useState<CustomColumn[]>([]);
  const [form, setForm] = useState(blank());
  const [errs, setErrs] = useState<Record<string, string>>({}); // inline errors under the add-bar boxes
  const [addOpen, setAddOpen] = useState(readAddOpen); // closed by default
  const barRef = useRef<HTMLDivElement>(null);
  const toolRef = useRef<HTMLDivElement>(null);
  const [nameDlg, setNameDlg] = useState(false);
  const [fixRow, setFixRow] = useState<Account | null>(null);
  const [histRow, setHistRow] = useState<Account | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const { toast, show, hide } = useToast();
  const [impMenu, setImpMenu] = useState(false);
  const undo = useUndoImport({
    refreshKey: undoKey,
    accountsName: title,
    onUndone: () => {
      onChanged();
      onTxChanged();
    },
    toast: show,
  });
  const { withConfirm, element } = useConfirmFlow();
  const g = useGridData(
    (q) => window.api.accounts.list(q),
    { oneOff },
    refreshKey,
  );

  // "Already in Master": search the field being typed in, ~200 ms after the last keystroke
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [match, setMatch] = useState<{
    field: SearchKey;
    text: string;
    items: Account[];
  } | null>(null);
  const reqId = useRef(0); // lets a slow answer be ignored once a newer keystroke has happened
  useEffect(() => {
    const field = focusKey as SearchKey | null;
    const min =
      field === "payee"
        ? 2
        : field === "account_no" || field === "ifsc"
          ? 3
          : 0;
    let t = field ? form[field].trim() : "";
    if (field === "account_no") t = t.replace(/\s/g, ""); // stored account numbers have no spaces
    const id = ++reqId.current;
    if (oneOff || !field || !min || t.length < min) {
      setMatch(null);
      return undefined;
    }
    const h = window.setTimeout(async () => {
      const items = await window.api.accounts.search(field, t);
      if (id === reqId.current) setMatch({ field, text: t, items });
    }, 200);
    return () => window.clearTimeout(h);
  }, [form, focusKey, oneOff]);

  const loadCustom = () =>
    window.api.customColumns.list("account").then(setCustom);
  useEffect(() => {
    loadCustom();
  }, [refreshKey]);

  const cols: GridCol[] = useMemo(
    () => [
      ...ACCOUNT_KEYS.map((k) => ({
        key: k,
        label: labels[k],
        w: W[k],
        grow: GROW[k],
        editable: k === "remarks",
      })),
      ...custom.map((c) => ({
        key: c.key,
        label: c.label,
        w: 150,
        editable: true,
      })),
    ],
    [labels, custom],
  );

  const text = (a: Account, c: GridCol) =>
    c.key.startsWith("x_")
      ? (JSON.parse(a.extra || "{}")[c.key] ?? "")
      : String((a as any)[c.key] ?? "");
  const showExisting = {
    label: "Show that record",
    run: (a: Account) => {
      g.clearFilters();
      g.setFilter("account_no", a.account_no);
    },
  };

  async function commit(
    a: Account,
    c: GridCol,
    value: string,
  ): Promise<string | null> {
    const changes: Partial<AccountInput> = c.key.startsWith("x_")
      ? { extra: { [c.key]: value } }
      : { [c.key]: value };
    const r = await withConfirm(
      (conf) => window.api.accounts.update(a.id, changes, conf),
      {
        title: "Check this change",
        payee: a.payee,
        existingAction: showExisting,
      },
    );
    if (!r) return null;
    if (!r.ok) {
      show(r.error ?? "Could not save", { tone: "error" });
      return null;
    }
    g.patch((x) => x.id === a.id, r.data!);
    onChanged(); // transactions and the entry list read from master, so they refresh
    return text(r.data!, c);
  }

  async function doCorrect(
    a: Account,
    changes: Partial<AccountInput>,
    auth: { password?: string; reason?: string },
  ): Promise<boolean | string> {
    const r = await withConfirm(
      (conf) => window.api.accounts.correct(a.id, changes, conf, auth),
      {
        title: "Check this change",
        payee: a.payee,
        existingAction: showExisting,
      },
    );
    if (!r) return false; // cancelled at a confirmation: dialog stays open
    if (!r.ok) return r.error ?? "Could not save";
    g.patch((x) => x.id === a.id, r.data!);
    onChanged(); // transactions and the entry list read from accounts, so they refresh
    show("Account updated");
    return true;
  }

  /** Open or close the "New account" bar and remember it for next time. Typed text is kept. */
  function setAdd(open: boolean) {
    setAddOpen(open);
    saveAddOpen(open);
    if (open)
      requestAnimationFrame(() =>
        first.current?.focus({ preventScroll: true }),
      );
    else {
      reqId.current++;
      setMatch(null);
      setErrs({});
    }
  }
  // Ctrl+N opens (or focuses) the "New account" bar, only while this tab is on screen and no dialog is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "n") return;
      if (oneOff || !toolRef.current?.offsetParent) return; // tab hidden or import open
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (addOpen) first.current?.focus();
      else setAdd(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, oneOff]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusField = (k: string) =>
    barRef.current
      ?.querySelector<HTMLInputElement>(`[data-k="${k}"]`)
      ?.focus();

  async function add() {
    const miss: Record<string, string> = {};
    for (const k of ACCOUNT_KEYS)
      if (REQUIRED.includes(k) && !form[k].replace(/\s/g, ""))
        miss[k] = `Fill in ${labels[k]}`;
    const keys = Object.keys(miss);
    if (keys.length) {
      setErrs(miss);
      focusField(keys[0]);
      return;
    }
    const r = await withConfirm(
      (conf) =>
        window.api.accounts.create(form as unknown as AccountInput, conf),
      {
        title: "Possible duplicate",
        payee: form.payee,
        existingAction: showExisting,
      },
    );
    if (!r) return;
    if (!r.ok) {
      // a problem with one box (e.g. a wrong IFSC) shows under that box; anything else as a toast
      if (r.field && r.field in form) {
        setErrs({ [r.field]: r.error ?? "Check this value" });
        focusField(r.field);
      } else show(r.error ?? "Could not add", { tone: "error" });
      return;
    }
    setErrs({});
    setForm(blank());
    show(`Added ${r.data!.payee}`);
    g.reload();
    onChanged();
    first.current?.focus();
  }
  const addWithAction = () => add();

  async function exportXlsx() {
    const r = await window.api.accounts.exportXlsx(g.query());
    if (r.ok) show(`Exported ${r.data!.rows.toLocaleString("en-IN")} rows`);
    else if (r.error !== "Cancelled")
      show(r.error ?? "Export failed", { tone: "error" });
  }

  if (mode === "import")
    return (
      <ImportPanel
        labels={labels}
        masterName={title}
        onClose={(changed) => {
          setMode("grid");
          if (changed) {
            g.reload();
            onChanged();
          }
        }}
      />
    );

  return (
    <>
      <div className="toolbar tb-grid" ref={toolRef}>
        <h2>{title}</h2>
        <input
          type="search"
          className="search"
          placeholder="Search all columns…"
          value={g.q}
          onChange={(e) => g.setQ(e.target.value)}
        />
        <span className="stat">
          <b>{g.total.toLocaleString("en-IN")}</b> accounts
        </span>
        <div className="seg" role="group" aria-label="Which accounts to show">
          <button
            type="button"
            className="ghost"
            aria-pressed={!oneOff}
            onClick={() => setOneOff(false)}
            title={`Accounts saved in ${title}`}
          >
            Saved
          </button>
          <button
            type="button"
            className="ghost"
            aria-pressed={oneOff}
            onClick={() => setOneOff(true)}
            title="Accounts typed on the Entry screen with “Save to master” switched off"
          >
            One-off
          </button>
        </div>
        {g.hasFilters && (
          <button className="ghost small" onClick={g.clearFilters}>
            Clear filters
          </button>
        )}
        <span className="grow" />
        <button
          type="button"
          disabled={oneOff}
          aria-expanded={addOpen && !oneOff}
          onClick={() => setAdd(!addOpen)}
          title={
            oneOff
              ? "Switch to Saved to add an account"
              : addOpen
                ? "Close the New account box (Esc)"
                : "Add a new account (Ctrl+N)"
          }
        >
          <Icon name="add" />
          Add account
        </button>
        <div className="splitbtn">
          <button className="tonal" onClick={() => setMode("import")}>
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
        <button
          onClick={exportXlsx}
          title={
            g.hasFilters
              ? "Exports only the rows shown (filters are on)"
              : oneOff
                ? "Exports all one-off accounts"
                : "Exports all accounts"
          }
        >
          <Icon name="export" />
          Export Excel{g.hasFilters ? " (filtered)" : ""}
        </button>
      </div>
      {undo.strip}

      {!oneOff && (
        <div
          className={`mm-wrap addwrap${addOpen ? " open" : ""}`}
          onFocus={(e) =>
            setFocusKey((e.target as HTMLElement).dataset.k ?? null)
          }
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setFocusKey(null);
          }}
        >
          <div className="addwrap-in">
          <div
            className="addbar"
            ref={barRef}
            role="group"
            aria-label="New account"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault(); // stops Enter on the Add button from adding twice
                addWithAction();
              } else if (e.key === "Escape") {
                if (match) {
                  reqId.current++;
                  setMatch(null);
                } else setAdd(false);
              }
            }}
          >
            <span className="addbar-title" aria-hidden="true">
              New account
            </span>
            {ACCOUNT_KEYS.map((k, i) => (
              <Field
                key={k}
                label={
                  <>
                    {labels[k]}
                    {REQUIRED.includes(k) && <span aria-hidden="true"> *</span>}
                  </>
                }
                error={errs[k]}
              >
                <input
                  ref={i === 0 ? first : undefined}
                  data-k={k}
                  value={form[k]}
                  aria-required={REQUIRED.includes(k) || undefined}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    const v =
                      k === "ifsc"
                        ? e.target.value.toUpperCase()
                        : e.target.value;
                    setForm((f) => ({ ...f, [k]: v }));
                    if (errs[k])
                      setErrs((x) => {
                        const n = { ...x };
                        delete n[k];
                        return n;
                      });
                  }}
                />
              </Field>
            ))}
            <button className="primary" onClick={addWithAction}>
              Add
            </button>
          </div>
          </div>
          {match && match.items.length > 0 && (
            <MasterMatchPanel
              items={match.items}
              field={match.field}
              text={match.text}
              typed={{
                payee: form.payee,
                account_no: form.account_no,
                ifsc: form.ifsc,
              }}
              labels={labels}
              masterName={title}
              onPick={(a) => {
                reqId.current++;
                setMatch(null);
                showExisting.run(a);
              }}
            />
          )}
        </div>
      )}

      <DataGrid<Account>
        cols={cols}
        rows={g.rows}
        total={g.total}
        rowKey={(a) => a.id}
        getText={text}
        onCommit={commit}
        sort={g.sort}
        onSort={g.toggleSort}
        filters={g.filters}
        onFilter={g.setFilter}
        onNeedMore={g.loadMore}
        actionsW={96}
        actions={(a) => (
          <>
            <button
              className="ghost"
              title="History"
              onClick={() => setHistRow(a)}
            >
              <Icon name="history" />
            </button>
            <button
              className="ghost"
              title="Edit beneficiary, account no, bank, branch or IFSC"
              onClick={() => setFixRow(a)}
            >
              <Icon name="edit" />
            </button>
          </>
        )}
        headerExtra={
          <button
            className="ghost icon small"
            title="Add custom column"
            aria-label="Add custom column"
            onClick={() => setNameDlg(true)}
          >
            <Icon name="add" />
          </button>
        }
        empty={
          g.loading
            ? "Loading…"
            : g.hasFilters
              ? "No accounts match these filters"
              : "No accounts yet. Use Import / Paste, or the Add row above."
        }
      />
      <div className="muted" style={{ fontSize: "var(--fs-sm)" }}>
        Double-click or <kbd>F2</kbd> to edit {labels.remarks} and custom
        columns · <kbd>Enter</kbd> saves · <kbd>Esc</kbd> cancels · use{" "}
        <Icon name="edit" className="ic-inline" /> to edit{" "}
        {LOCKED.map((k) => labels[k]).join(", ")} · changes here update every
        transaction that uses the account.
      </div>

      {nameDlg && (
        <NameDialog
          title="New column"
          initial=""
          onClose={() => setNameDlg(false)}
          onSubmit={async (n) => {
            const r = await window.api.customColumns.add("account", n);
            if (!r.ok) return r.error ?? "Failed";
            await loadCustom();
            return null;
          }}
        />
      )}

      {histRow && (
        <HistoryDialog
          kind="accounts"
          id={histRow.id}
          createdAt={histRow.created_at}
          summary={
            <>
              <strong>{histRow.payee}</strong> · {histRow.account_no}
            </>
          }
          labels={labels}
          onClose={() => setHistRow(null)}
        />
      )}

      {fixRow && (
        <CorrectDialog
          title="Edit this account"
          noun="account"
          subject={
            <>
              <strong>{fixRow.payee}</strong>
              <span className="muted">
                {" "}
                · used by {fixRow.use_count} transaction
                {fixRow.use_count === 1 ? "" : "s"}, which will all show the new
                details
              </span>
            </>
          }
          createdAt={fixRow.created_at}
          fields={LOCKED.map((k) => ({
            key: k,
            label: labels[k],
            value: fixRow[k],
            text: fixRow[k],
            was: fixRow[k] || "blank",
            maxLength: k === "account_no" ? 60 : undefined,
            parse:
              k === "ifsc"
                ? (t: string) => ({ value: t.trim().toUpperCase() })
                : undefined,
          }))}
          onClose={() => setFixRow(null)}
          onSubmit={(ch, auth) =>
            doCorrect(fixRow, ch as Partial<AccountInput>, auth)
          }
        />
      )}

      {element}
      {undo.dialog}
      <Toast t={toast} onClose={hide} />
    </>
  );
}
