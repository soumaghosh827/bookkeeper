import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AccField,
  ColumnMapping,
  CustomColumn,
  FieldConflict,
  Labels,
  TxImportAnalysis,
  TxImportException,
  TxImportFileInfo,
  TxImportOptions,
  TxImportResult,
  TxMatchChoice,
  TxMatchKind,
} from "@shared/types";
import ImportShell from "../components/ImportShell";
import CaseTag from "../components/CaseTag";
import type { CaseCode } from "@shared/importCases";
import AskDialog from "@/components/AskDialog";
import AccountConflictCard from "../components/AccountConflictCard";
import MappingTable from "../components/MappingTable";
import SheetPicker from "../components/SheetPicker";
import MatchDecisionCard, {
  effectiveChoice,
  type MatchDefaults,
  type MatchOverrides,
} from "../components/MatchDecisionCard";
import { useAccountChoices } from "../lib/useAccountChoices";

type Step = "pick" | "map" | "review" | "done";
type Kind = TxImportException["kind"];
type AmountKind = "zero_amount" | "high_value";
type Decision = NonNullable<TxImportOptions["decisions"]>[string];
type AccGroup = {
  no: string;
  payee: string;
  rows: number[];
  rowCount: number;
  diffId?: string; // set when the account already exists and differs from the file
  fields: Map<AccField, FieldConflict>;
};

const CORE = [
  "payee",
  "account_no",
  "bank",
  "branch",
  "ifsc",
  "remarks",
  "reference_no",
  "entry_date",
  "amount_paise",
  "utr",
  "notes",
] as const;
const REQUIRED = ["payee", "account_no", "amount_paise"] as const;
const KIND_LABEL: Record<Kind, string> = {
  master_diff: "Different from saved",
  file_conflict: "Rows do not agree",
  zero_amount: "Zero amount",
  high_value: "Large amount",
  look_alike: "May be a typo",
  unverified_no: "Long number",
};
const KIND_CODE: Record<Kind, CaseCode> = {
  master_diff: "A01",
  file_conflict: "A02",
  look_alike: "A03",
  unverified_no: "A05",
  zero_amount: "T06",
  high_value: "T07",
};
const isAmt = (k: Kind): k is AmountKind =>
  k === "zero_amount" || k === "high_value";
const MAX_ROWS = 300; // rows beyond this follow the bulk rules; keeps the dialog fast
const num = (x: number) => x.toLocaleString("en-IN");

/** Transactions import: choose file -> match columns -> review (bulk rules + exceptions only) -> import. */
export default function TxImportDialog({
  labels,
  masterName = "Master",
  onClose,
}: {
  labels: Labels;
  masterName?: string;
  onClose: (changed: boolean) => void;
}) {
  const [step, setStep] = useState<Step>("pick");
  const [info, setInfo] = useState<TxImportFileInfo | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>([]);
  const [custom, setCustom] = useState<CustomColumn[]>([]);
  const [an, setAn] = useState<TxImportAnalysis | null>(null);
  const [opt, setOpt] = useState<
    Pick<TxImportOptions, "newAccounts" | "masterDiff">
  >({ newAccounts: "master", masterDiff: "keep" });
  const [kinds, setKinds] = useState<Set<AmountKind>>(new Set());
  const [matchDef, setMatchDef] = useState<MatchDefaults>({}); // group choice per kind
  const [matchOv, setMatchOv] = useState<MatchOverrides>({}); // single-row choices
  const [reviewed, setReviewed] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [busy, setBusy] = useState(false);
  const flashStop = useRef<() => void>();
  useEffect(() => () => flashStop.current?.(), []);
  const [activeSec, setActiveSec] = useState("");
  const jumping = useRef(false); // while a chip click scrolls, the click decides
  useEffect(() => {
    let raf = 0;
    const update = (e: Event) => {
      if (jumping.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const secs = [...document.querySelectorAll<HTMLElement>(".imp-sec[id]")];
        if (!secs.length) return;
        const bar = document.querySelector(".imp-jump");
        const line = (bar?.getBoundingClientRect().bottom ?? 0) + 24;
        const t = e.target as HTMLElement;
        const atEnd =
          !!t.scrollHeight && t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
        let cur = secs[0];
        for (const s of secs) if (s.getBoundingClientRect().top <= line) cur = s;
        setActiveSec((atEnd ? secs[secs.length - 1] : cur).id);
      });
    };
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("scroll", update, true);
      cancelAnimationFrame(raf);
    };
  }, []);
  const [repeat, setRepeat] = useState<TxImportFileInfo | null>(null); // a file imported before, waiting for the person's choice
  const [err, setErr] = useState("");
  const [result, setResult] = useState<TxImportResult | null>(null);

  const {
    dec,
    fc,
    setDecision,
    setChoice,
    reset: resetChoices,
  } = useAccountChoices<Decision>();

  useEffect(() => {
    Promise.all([
      window.api.customColumns.list("account"),
      window.api.customColumns.list("transaction"),
    ]).then(([a, t]) => setCustom([...a, ...t]));
    return () => {
      window.api.txImport.cancel();
    }; // the loaded file never outlives the dialog
  }, []);

  const guard = async (fn: () => Promise<void>) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    window.api.txImport.cancel();
    onClose(step === "done");
  };

  const pickFile = () =>
    guard(async () => {
      const r = await window.api.txImport.pickFile();
      if (r.ok) loaded(r.data!);
      else if (r.error !== "Cancelled")
        setErr(r.error ?? "Could not read the file");
    });

  const proceed = (i: TxImportFileInfo) => {
    setInfo(i);
    setMapping(i.mapping);
    setAn(null);
    setStep("map");
  };

  const loaded = (i: TxImportFileInfo) => {
    if (i.alreadyImported)
      setRepeat(i); // ask first; the column step opens only after "Continue anyway"
    else proceed(i);
  };

  const changeSheet = (name: string) =>
    guard(async () => {
      const r = await window.api.txImport.selectSheet(name);
      if (r.ok) loaded(r.data!);
      else setErr(r.error ?? "Could not read this sheet");
    });

  const check = () =>
    guard(async () => {
      const r = await window.api.txImport.analyze(mapping);
      if (!r.ok) return setErr(r.error ?? "Check failed");
      setAn(r.data!);
      resetChoices();
      setKinds(new Set<AmountKind>(["high_value"]));
      setMatchDef({});
      setMatchOv({});
      setReviewed(false);
      setShowRejected(false);
      setStep("review");
    });

  const doImport = () =>
    guard(async () => {
      const r = await window.api.txImport.commit({
        ...opt,
        confirmKinds: [...kinds],
        decisions: dec,
        fieldChoices: fc,
        matchDefaults: matchDef,
        matchChoices: matchOv,
      });
      if (r.ok) {
        setResult(r.data!);
        setStep("done");
      } else setErr(r.error ?? "Import failed");
    });

  const changeMapping = (m: ColumnMapping) => {
    setMapping(m);
    setAn(null);
  };

  const missing = REQUIRED.filter((k) => !mapping.includes(k));

  const toggleKind = (k: AmountKind) =>
    setKinds((s) => {
      const c = new Set(s);
      c.has(k) ? c.delete(k) : c.add(k);
      return c;
    });

  const exc = an?.exceptions ?? [];

  const txExc = exc.filter((e) => isAmt(e.kind));

  const likeExc = exc.filter((e) => e.kind === "look_alike");
  const unvExc = exc.filter((e) => e.kind === "unverified_no");

  const count = useMemo(() => {
    const c: Record<Kind, number> = {
      master_diff: 0,
      file_conflict: 0,
      zero_amount: 0,
      high_value: 0,
      look_alike: 0,
      unverified_no: 0,
    };
    for (const e of exc) c[e.kind]++;
    return c;
  }, [exc]);

  const accGroups = useMemo(() => {
    const m = new Map<string, AccGroup>();
    for (const e of exc) {
      if (
        isAmt(e.kind) ||
        e.kind === "look_alike" ||
        e.kind === "unverified_no"
      )
        continue;
      let g = m.get(e.account_no);
      if (!g) {
        g = {
          no: e.account_no,
          payee: e.payee,
          rows: e.rows,
          rowCount: e.rowCount,
          fields: new Map(),
        };
        m.set(e.account_no, g);
      }
      if (e.kind === "master_diff") g.diffId = e.id;
      for (const f of e.fields ?? []) g.fields.set(f.field, f);
    }
    return [...m.values()];
  }, [exc]);

  const skippedLike = [
    ...likeExc.filter((e) => dec[e.id] === "skip"),
    ...unvExc.filter((e) => dec[e.id] !== "import"),
  ];
  const skippedNos = new Set(skippedLike.map((e) => e.account_no));
  const likeRows = skippedLike.reduce((s, e) => s + e.rowCount, 0);

  const matches = an?.matches ?? [];
  const choiceByRow = new Map(
    matches.map((m) => [m.row, effectiveChoice(m, matchDef, matchOv)]),
  );
  const choices = [...choiceByRow.values()];
  const newFromMatches = choices.filter((c) => c === "new").length;
  const linkCount = choices.filter((c) => c === "link").length;
  const reviewNew = matches.filter(
    (m) => m.kind !== "file_twin" && choiceByRow.get(m.row) === "new",
  ).length; // a saved-looking row imported anyway; repeated file rows kept separate are today's behaviour
  const needsReview = linkCount + reviewNew > 0;

  // zero / high-value checks only matter for rows that will really be imported as new
  const blocked = exc.filter(
    (e) =>
      isAmt(e.kind) &&
      !skippedNos.has(e.account_no) &&
      (choiceByRow.get(e.rows[0]) ?? "new") === "new" &&
      !(
        dec[e.id] === "import" ||
        (dec[e.id] !== "skip" && kinds.has(e.kind as AmountKind))
      ),
  ).length;

  const willImport = an
    ? an.transactions.fresh + newFromMatches - blocked - likeRows
    : 0;

  const importLabel =
    willImport > 0 && linkCount > 0
      ? `Import ${num(willImport)} new · link ${num(linkCount)} ${linkCount === 1 ? "reference" : "references"}`
      : linkCount > 0 && willImport <= 0
        ? `Add ${num(linkCount)} ${linkCount === 1 ? "reference" : "references"}`
        : `Import ${num(willImport)} transactions`;
  const nothingToDo = willImport <= 0 && linkCount === 0;

  // where every row of the file goes; the parts add up to the file's row count
  const dupSkipped = matches.length - newFromMatches - linkCount;
  const unvRows = unvExc
    .filter((e) => dec[e.id] !== "import")
    .reduce((s, e) => s + e.rowCount, 0);
  const rowParts: [number, string][] = an
    ? [
        [Math.max(0, willImport), "to import"],
        [an.transactions.exists, "already saved"],
        [linkCount, "only add a reference"],
        [dupSkipped, "skipped as duplicates"],
        [unvRows, "skipped: long account number"],
        [likeRows - unvRows, "skipped: look-alike account"],
        [blocked, "skipped: zero or high value not ticked"],
        [an.rejectedCount, "rejected"],
      ]
    : [];

  const onMatchDefault = (kind: TxMatchKind, choice: TxMatchChoice) => {
    setMatchDef((d) => ({ ...d, [kind]: choice }));
    setMatchOv((o) => {
      const n = { ...o };
      for (const m of matches) if (m.kind === kind) delete n[String(m.row)]; // a group choice replaces single-row ones
      return n;
    });
    setReviewed(false);
  };

  const onMatchOverride = (row: number, choice: TxMatchChoice | null) => {
    setMatchOv((o) => {
      const n = { ...o };
      if (choice) n[String(row)] = choice;
      else delete n[String(row)];
      return n;
    });
    setReviewed(false);
  };

  const optionLabel = (k: (typeof CORE)[number]) =>
    k === "remarks"
      ? `${labels.remarks} (of the account)`
      : k === "notes"
        ? `${labels.notes} (of this transaction)`
        : labels[k];

  // jump bar: one button per review section that is on the page
  const sections: { id: string; label: string; n?: number }[] = an
    ? [
        { id: "imp-sec-options", label: "Before you import" },
        ...(matches.length
          ? [
              {
                id: "imp-sec-matches",
                label: "Repeated rows",
                n: matches.length,
              },
            ]
          : []),
        ...(accGroups.length
          ? [
              {
                id: "imp-sec-accounts",
                label: "Check accounts",
                n: accGroups.length,
              },
            ]
          : []),
        ...(txExc.length
          ? [
              {
                id: "imp-sec-txchecks",
                label: "Check amounts",
                n: txExc.length,
              },
            ]
          : []),
        ...(an.rejectedCount > 0
          ? [
              {
                id: "imp-sec-rejected",
                label: "Error rows",
                n: an.rejectedCount,
              },
            ]
          : []),
      ]
    : [];
  const jumpTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    flashStop.current?.(); // clears any earlier jump
    jumping.current = true;
    setActiveSec(id);
    // land the card just below the pinned chips row, measured, not guessed
    const bar = document.querySelector<HTMLElement>(".imp-jump");
    const pinnedTop = bar ? parseFloat(getComputedStyle(bar).top) : NaN;
    if (bar && Number.isFinite(pinnedTop))
      el.style.scrollMarginTop = `${pinnedTop + bar.offsetHeight + 20}px`;
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    let wait = 0;
    let hide = 0;
    const show = () => {
      jumping.current = false;
      window.removeEventListener("scroll", quiet, true);
      void el.offsetWidth; // lets the same chip restart the flash
      el.classList.add("imp-flash");
      hide = window.setTimeout(() => el.classList.remove("imp-flash"), 1200);
    };
    // flash only after the page has stopped scrolling
    const arm = (ms: number) => {
      window.clearTimeout(wait);
      wait = window.setTimeout(show, ms);
    };
    const quiet = () => arm(150);
    window.addEventListener("scroll", quiet, true);
    arm(200); // covers a jump that needs no scrolling
    flashStop.current = () => {
      jumping.current = false;
      window.removeEventListener("scroll", quiet, true);
      window.clearTimeout(wait);
      window.clearTimeout(hide);
      el.classList.remove("imp-flash");
    };
  };

  const excTable = (
    list: TxImportException[],
    title: string,
    hint: string,
    id?: string,
  ) =>
    list.length > 0 && (
      <div id={id} className="card imp-sec" style={{ marginBottom: 12 }}>
        <h3>
          {title} <small>· {hint}</small>
        </h3>
        <div style={{ maxHeight: 280, overflow: "auto" }}>
          <table className="maptable exc-tbl">
            <thead>
              <tr>
                <th>Problem</th>
                <th>{labels.account_no}</th>
                <th>{labels.payee}</th>
                <th>What we found</th>
                <th>Rows</th>
                <th>What to do</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, MAX_ROWS).map((e) => (
                <tr key={e.id}>
                  <td>
                    <CaseTag code={KIND_CODE[e.kind]} /> {KIND_LABEL[e.kind]}
                  </td>
                  <td className="mono">{e.account_no}</td>
                  <td>{e.payee}</td>
                  <td>{e.detail}</td>
                  <td>
                    {e.rows.join(", ")}
                    {e.rowCount > e.rows.length
                      ? ` +${e.rowCount - e.rows.length}`
                      : ""}
                  </td>
                  <td>
                    {e.kind === "master_diff" && (
                      <select
                        value={dec[e.id] ?? ""}
                        onChange={(ev) => setDecision(e.id, ev.target.value)}
                      >
                        <option value="">Same as above</option>
                        <option value="keep">Keep what is saved</option>
                        <option value="update">Use the file's details</option>
                      </select>
                    )}
                    {isAmt(e.kind) && (
                      <select
                        value={dec[e.id] ?? ""}
                        onChange={(ev) => setDecision(e.id, ev.target.value)}
                      >
                        <option value="">Same as above</option>
                        <option value="import">Import this row</option>
                        <option value="skip">Do not import</option>
                      </select>
                    )}
                    {e.kind === "look_alike" && (
                      <select
                        value={dec[e.id] ?? ""}
                        onChange={(ev) => setDecision(e.id, ev.target.value)}
                      >
                        <option value="">Add as a new account</option>
                        <option value="skip">Skip these rows</option>
                      </select>
                    )}
                    {e.kind === "unverified_no" && (
                      <select
                        value={dec[e.id] ?? ""}
                        onChange={(ev) => setDecision(e.id, ev.target.value)}
                      >
                        <option value="">Skip these rows until checked</option>
                        <option value="import">Import as shown</option>
                      </select>
                    )}
                    {e.kind === "file_conflict" && (
                      <span className="muted">
                        First value used, unless you pick one in the account
                        card below
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.length > MAX_ROWS && (
          <p className="muted" style={{ marginTop: 6 }}>
            Showing the first {MAX_ROWS} of {num(list.length)}. The rest follow
            the choice above.
          </p>
        )}
      </div>
    );

  const actions =
    step === "map" ? (
      <>
        <button
          onClick={() => {
            setStep("pick");
            setAn(null);
          }}
        >
          Choose another file
        </button>
        <button
          className="primary"
          disabled={busy || missing.length > 0}
          onClick={check}
        >
          Check file
        </button>
      </>
    ) : step === "review" ? (
      <>
        <button onClick={() => setStep("map")}>Back to columns</button>
        <button
          className="primary"
          disabled={busy || nothingToDo || (needsReview && !reviewed)}
          onClick={doImport}
        >
          {importLabel}
        </button>
      </>
    ) : null;

  return (
    <>
      <ImportShell
        title="Import transactions from Excel"
        closeLabel={step === "done" ? "Close" : "Cancel"}
        onClose={close}
        busy={busy}
        error={err}
        actions={actions}
      >
        {step === "pick" && (
          <div className="card">
            <h3>Choose the Excel file</h3>
            <p className="muted">
              The sheet with the most compatible column names is chosen for you,
              and you can change it on the next screen. Title or blank rows
              above the column names are skipped automatically.
            </p>
            <p className="muted">
              Needed columns: {REQUIRED.map((k) => labels[k]).join(", ")}. Each
              row becomes one transaction; its account is added to your accounts
              if it is not there yet. Rows without an account number are
              skipped.
            </p>
            <button className="primary" disabled={busy} onClick={pickFile}>
              Choose Excel file…
            </button>
          </div>
        )}

        {step === "map" && info && (
          <div className="card">
            <h3>
              Match columns{" "}
              <small>
                · {info.source} · {num(info.rowCount)} rows
                {info.headerRow > 1
                  ? ` · column names found in row ${info.headerRow}`
                  : ""}
              </small>
            </h3>
            <SheetPicker
              sheets={info.sheets}
              value={info.sheet}
              disabled={busy}
              onChange={changeSheet}
            />
            <MappingTable
              headers={info.headers}
              mapping={mapping}
              onChange={changeMapping}
              fields={CORE.map((k) => ({ key: k, label: optionLabel(k) }))}
              custom={custom}
            />
            {missing.length > 0 && (
              <p className="error" style={{ marginTop: 8 }}>
                Still to match: {missing.map((k) => labels[k]).join(", ")}
              </p>
            )}
            {!mapping.includes("entry_date") && (
              <p className="muted" style={{ marginTop: 8 }}>
                No {labels.entry_date} column matched: every transaction will
                get today’s date.
              </p>
            )}
          </div>
        )}

        {step === "review" && an && (
          <>
            <div className="chips" style={{ marginBottom: 12 }}>
              <span className="chip ok">
                {num(Math.max(0, willImport))} new transactions to import
              </span>
              {an.transactions.exists > 0 && (
                <span className="chip">
                  {num(an.transactions.exists)} already saved (same reference)
                </span>
              )}
              {matches.length > 0 && (
                <span className="chip warn">
                  {num(matches.length)} repeated rows · check below
                </span>
              )}
              <span className="chip">{num(an.accounts.new)} new accounts</span>
              <span className="chip">
                {num(an.accounts.existing)} accounts already saved
              </span>
              {an.infoTwins > 0 && (
                <span className="chip">
                  {num(an.infoTwins)} rows share account, amount and date with
                  another transaction but have a different reference (kept)
                </span>
              )}
              {an.rejectedCount > 0 && (
                <span className="chip bad">
                  {num(an.rejectedCount)} error rows
                </span>
              )}
            </div>
            <p className="muted" style={{ margin: "0 0 12px" }}>
              {num(an.total)} rows in the file:{" "}
              {rowParts
                .filter(([n]) => n > 0)
                .map(([n, t]) => `${num(n)} ${t}`)
                .join(" · ")}
            </p>
            {an.dateMode === "today" && (
              <div className="notice" style={{ marginBottom: 12 }}>
                No date column was matched, so every transaction gets today’s
                date.
              </div>
            )}

            {sections.length > 1 && (
              <nav className="imp-jump" aria-label="Jump to a section">
                {sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="small"
                    aria-current={
                      (activeSec || sections[0].id) === s.id ? "true" : undefined
                    }
                    onClick={() => jumpTo(s.id)}
                  >
                    {s.label}
                    {s.n != null && (
                      <span className="imp-jump-n">{num(s.n)}</span>
                    )}
                  </button>
                ))}
              </nav>
            )}
            <div
              id="imp-sec-options"
              className="card imp-sec"
              style={{ marginBottom: 12 }}
            >
              <h3>Before you import</h3>
              <p className="muted" style={{ margin: "-4px 0 12px" }}>
                We have chosen the recommended options for you. Change them
                only if you want.
                {needsReview &&
                  " Also tick the box under Repeated rows before you import."}
              </p>
              {(an.accounts.new > 0 || an.accounts.oneOffExisting > 0) && (
                <div className="field imp-q" style={{ maxWidth: 560 }}>
                  <label>
                    {an.accounts.new > 0
                      ? `${num(an.accounts.new)} new account${an.accounts.new === 1 ? "" : "s"} in this file. What should we do?`
                      : `${num(an.accounts.oneOffExisting)} account${an.accounts.oneOffExisting === 1 ? "" : "s"} in this file ${an.accounts.oneOffExisting === 1 ? "was" : "were"} saved before as one-off. What should we do?`}
                  </label>
                  <select
                    value={opt.newAccounts}
                    onChange={(e) =>
                      setOpt({
                        ...opt,
                        newAccounts: e.target
                          .value as TxImportOptions["newAccounts"],
                      })
                    }
                  >
                    <option value="master">
                      Add to {masterName} (used for suggestions)
                    </option>
                    <option value="oneoff">
                      Use for these transactions only (not added to {masterName}{" "}
                      or suggestions)
                    </option>
                  </select>
                  {an.accounts.new > 0 && an.accounts.oneOffExisting > 0 && (
                    <p className="muted" style={{ margin: "4px 0 0" }}>
                      {num(an.accounts.oneOffExisting)} more saved before as
                      one-off also follow this choice.
                    </p>
                  )}
                </div>
              )}

              {count.master_diff > 0 && (
                <div className="field imp-q" style={{ maxWidth: 560 }}>
                  <label>
                    {num(count.master_diff)} saved account
                    {count.master_diff === 1 ? " has" : "s have"} different
                    details in this file. What should we do?
                  </label>
                  <select
                    value={opt.masterDiff}
                    onChange={(e) =>
                      setOpt({
                        ...opt,
                        masterDiff: e.target
                          .value as TxImportOptions["masterDiff"],
                      })
                    }
                  >
                    <option value="keep">Keep what is saved (recommended)</option>
                    <option value="update">
                      Use the file's details (older transactions change too)
                    </option>
                  </select>
                </div>
              )}

              {(count.zero_amount > 0 || count.high_value > 0) && (
                <p className="imp-q-title">Rows with unusual amount</p>
              )}

              {count.zero_amount > 0 && (
                <label
                  className="check"
                  style={{ display: "flex", marginBottom: 6 }}
                >
                  <input
                    type="checkbox"
                    checked={kinds.has("zero_amount")}
                    onChange={() => toggleKind("zero_amount")}
                  />{" "}
                  Also import the {num(count.zero_amount)} row
                  {count.zero_amount === 1 ? "" : "s"} with a zero amount
                </label>
              )}

              {count.high_value > 0 && (
                <label
                  className="check"
                  style={{ display: "flex", marginBottom: 6 }}
                >
                  <input
                    type="checkbox"
                    checked={kinds.has("high_value")}
                    onChange={() => toggleKind("high_value")}
                  />{" "}
                  Also import the {num(count.high_value)} row
                  {count.high_value === 1 ? "" : "s"} of ₹1 Cr or more
                </label>
              )}

              {an.accounts.new === 0 &&
                count.master_diff === 0 &&
                matches.length === 0 &&
                count.zero_amount === 0 &&
                count.high_value === 0 &&
                count.look_alike === 0 && (
                  <p className="muted">
                    Nothing needs a decision. Everything in the file is clean.
                  </p>
                )}
            </div>

            {matches.length > 0 && (
              <div id="imp-sec-matches" className="imp-sec">
            <MatchDecisionCard
              matches={matches}
              defaults={matchDef}
              overrides={matchOv}
              onDefault={onMatchDefault}
              onOverride={onMatchOverride}
              labels={labels}
              maxRows={MAX_ROWS}
            />
              </div>
            )}
            {needsReview && (
              <label
                className="check"
                style={{ display: "flex", marginBottom: 12 }}
              >
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                />{" "}
                I have checked what happens to these{" "}
                {num(linkCount + reviewNew)} rows
              </label>
            )}

            {excTable(
              unvExc,
              "Account numbers with 16 digits or more",
              "Excel may have cut these numbers · skipped unless you choose Import as shown",
            )}

            {excTable(
              likeExc,
              "Account numbers that may have a typo",
              `same name and IFSC as an account in ${masterName}, but a different account number`,
            )}

            {accGroups.length > 0 && (
              <div id="imp-sec-accounts" className="imp-sec">
            <AccountConflictCard
              items={accGroups.map((g) => ({
                key: g.no,
                account_no: g.no,
                payee: g.payee,
                rows: g.rows,
                rowCount: g.rowCount,
                decisionKey: g.diffId,
                fields: [...g.fields.values()],
              }))}
              rule={opt.masterDiff}
              decisions={dec}
              onDecision={setDecision}
              choices={fc}
              onChoice={setChoice}
              title={`Accounts with different details (${num(accGroups.length)})`}
              hint={`choose what to save in ${masterName}`}
              maxItems={MAX_ROWS}
            />
              </div>
            )}

            {excTable(
              txExc,
              "Check these amounts",
              "zero amount, or ₹1 Cr or more · choose for each row here, or use the boxes above for all",
              "imp-sec-txchecks",
            )}

            {an.rejectedCount > 0 && (
              <div id="imp-sec-rejected" className="card imp-sec">
                <h3>
                  Error rows ({num(an.rejectedCount)}){" "}
                  <small>· these will not be imported</small>
                </h3>
                <p className="muted">
                  Fix them in Excel and import the file again. Rows already
                  imported are recognised and skipped.
                </p>
                <button
                  className="small"
                  onClick={() => setShowRejected((s) => !s)}
                >
                  {showRejected ? "Hide list" : "Show list"}
                </button>
                {showRejected && (
                  <div
                    style={{ maxHeight: 240, overflow: "auto", marginTop: 8 }}
                  >
                    <table className="maptable">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Reason</th>
                          <th>{labels.payee}</th>
                          <th>{labels.account_no}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {an.rejected.map((r) => (
                          <tr key={r.row}>
                            <td>{r.row}</td>
                            <td className="error">{r.reason}</td>
                            <td>{r.values.payee}</td>
                            <td className="mono">{r.values.account_no}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {an.rejectedCount > an.rejected.length && (
                  <p className="muted" style={{ marginTop: 6 }}>
                    Showing the first {an.rejected.length}.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {step === "done" && result && (
          <div className="card">
            <h3>Import finished</h3>
            <p className="muted" style={{ margin: "0 0 6px" }}>
              Transactions
            </p>
            <div className="chips">
              <span className={result.txAdded > 0 ? "chip ok" : "chip"}>
                {num(result.txAdded)} added
              </span>
              {result.txSkippedExisting > 0 && (
                <span className="chip">
                  {num(result.txSkippedExisting)} skipped: already saved
                </span>
              )}
              {result.refsLinked > 0 && (
                <span className="chip ok">
                  {num(result.refsLinked)} references added to saved
                  transactions
                </span>
              )}
              {result.txSkippedMatched > 0 && (
                <span className="chip">
                  {num(result.txSkippedMatched)} skipped: matched a saved
                  transaction
                </span>
              )}
              {result.txSkippedUnconfirmed > 0 && (
                <span className="chip warn">
                  {num(result.txSkippedUnconfirmed)} skipped: zero or
                  high-value, not confirmed
                </span>
              )}
              {result.txSkippedLookAlike > 0 && (
                <span className="chip warn">
                  {num(result.txSkippedLookAlike)} skipped: look-alike account
                </span>
              )}
              {result.txSkippedUnverified > 0 && (
                <span className="chip warn">
                  {num(result.txSkippedUnverified)} skipped: long account
                  number not confirmed
                </span>
              )}
            </div>
            <p className="muted" style={{ margin: "12px 0 6px" }}>
              Accounts
            </p>
            <div className="chips">
              <span className={result.accountsAdded > 0 ? "chip ok" : "chip"}>
                {num(result.accountsAdded)} added
              </span>
              <span className="chip">
                {num(result.accountsUpdated)} updated
              </span>
              {result.accountsPromoted > 0 && (
                <span className="chip">
                  {num(result.accountsPromoted)} moved to {masterName}
                </span>
              )}
            </div>
            <p className="muted" style={{ marginTop: 12 }}>
              Made a mistake? Use “Undo last import” on the Transactions
              toolbar.
            </p>
          </div>
        )}
      </ImportShell>

      {repeat?.alreadyImported && (
        <AskDialog
          title="Import this file again?"
          confirmLabel="Continue anyway"
          onResult={(ok) => {
            const i = repeat;
            setRepeat(null);
            if (ok && i) proceed(i);
            else {
              window.api.txImport.cancel();
              setInfo(null);
              setAn(null);
              setStep("pick");
            }
          }}
        >
          <p>
            This data was already imported on{" "}
            <b>{new Date(repeat.alreadyImported.on).toLocaleString("en-IN")}</b>
            {repeat.alreadyImported.file !== repeat.source
              ? ` (as ${repeat.alreadyImported.file})`
              : ""}
            .
          </p>
          <p>Continuing only adds transactions that are not already saved.</p>
        </AskDialog>
      )}
    </>
  );
}
