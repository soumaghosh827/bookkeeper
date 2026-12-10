import { useState } from "react";
import {
  ACCOUNT_KEYS,
  type HeaderMode,
  type ColumnMapping,
  type ImportFileInfo,
  type Labels,
  type MasterAnalysis,
} from "@shared/types";
import AccountConflictCard from "../components/AccountConflictCard";
import { CaseText } from "../components/CaseTag";
import MappingTable from "../components/MappingTable";
import SheetPicker from "../components/SheetPicker";
import AskDialog from "../components/AskDialog";
import ImportShell from "../components/ImportShell";
import { useAccountChoices } from "../lib/useAccountChoices";
import { useJumpBar } from "../lib/useJumpBar";

type Step = "source" | "map" | "done";

/** Master import: Excel file or pasted cells -> map columns -> check rows (duplicates flagged) -> import. */
export default function ImportPanel({
  labels,
  masterName,
  onClose,
}: {
  labels: Labels;
  masterName: string;
  onClose: (changed: boolean) => void;
}) {
  const [step, setStep] = useState<Step>("source");
  const [text, setText] = useState("");
  const [headerMode, setHeaderMode] = useState<HeaderMode>("auto");
  const [info, setInfo] = useState<ImportFileInfo | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>([]);
  const [an, setAn] = useState<MasterAnalysis | null>(null);
  const [rule, setRule] = useState<"keep" | "update">("keep");
  const [simRule, setSimRule] = useState<"add" | "skip">("skip");
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<ImportFileInfo | null>(null); // a file that was imported before, waiting for the person's choice
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{
    added: number;
    updated: number;
    unchanged: number;
    skipped: number;
    invalid: number;
  } | null>(null);

  const {
    dec,
    fc,
    setDecision,
    setChoice,
    reset: resetChoices,
  } = useAccountChoices();

  const proceed = (i: ImportFileInfo) => {
    setInfo(i);
    setMapping(i.mapping);
    setAn(null);
    setStep("map");
  };

  const loaded = (i: ImportFileInfo) => {
    if (i.alreadyImported)
      setRepeat(i); // ask first; the mapping step opens only after "Continue anyway"
    else proceed(i);
  };

  const guard = async (fn: () => Promise<void>) => {
    setErr("");
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const pickFile = () =>
    guard(async () => {
      const r = await window.api.masterImport.pickFile();
      if (r.ok) loaded(r.data!);
      else if (r.error !== "Cancelled")
        setErr(r.error ?? "Could not read the file");
    });
  const changeSheet = (name: string) =>
    guard(async () => {
      const r = await window.api.masterImport.selectSheet(name);
      if (r.ok) loaded(r.data!);
      else setErr(r.error ?? "Could not read this sheet");
    });
  const usePaste = () =>
    guard(async () => {
      const r = await window.api.masterImport.loadPaste(text, headerMode);
      r.ok ? loaded(r.data!) : setErr(r.error ?? "Nothing to import");
    });
  const check = () =>
    guard(async () => {
      const r = await window.api.masterImport.analyze(mapping);
      if (r.ok) {
        setAn(r.data!);
        resetChoices();
      } else setErr(r.error ?? "Check failed");
    });
  const doImport = () =>
    guard(async () => {
      const r = await window.api.masterImport.commitPlan(mapping, {
        existingRule: rule,
        similarRule: simRule,
        decisions: dec as Record<string, "keep" | "update" | "add" | "skip">,
        fieldChoices: fc,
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
  const skipCount = an
    ? an.items.filter((i) =>
        i.unverified
          ? (dec[i.key] ?? "skip") === "skip"
          : i.similar && (dec[i.key] ?? simRule) === "skip",
      ).length
    : 0;
  const addCount = an ? an.fresh - skipCount : 0;
  const newCount = addCount + (an?.promote ?? 0); // promoted one-off accounts also join the list
  // Existing accounts that will really be changed: replaced by the file's details
  // (rule or per-account decision), or given a value picked in "Accounts needing a look".
  const updateCount = an
    ? an.items.filter(
        (i) =>
          !i.isNew &&
          ((i.differs && (dec[i.key] ?? rule) === "update") || !!fc[i.key]),
      ).length
    : 0;
  const importLabel =
    newCount > 0 && updateCount > 0
      ? `Import ${newCount} new · update ${updateCount}`
      : updateCount > 0
        ? `Update ${updateCount} ${updateCount === 1 ? "account" : "accounts"}`
        : `Import ${newCount} new`;

  const hasQuestions = !!an && (an.existing > an.unchanged || an.similar > 0);
  const sections: { id: string; label: string; n?: number }[] = an
    ? [
        ...(hasQuestions
          ? [{ id: "imp-sec-options", label: "Before you import" }]
          : []),
        ...(an.items.length > 0
          ? [
              {
                id: "imp-sec-accounts",
                label: "Check accounts",
                n: an.items.length,
              },
            ]
          : []),
        ...(an.invalid.length > 0
          ? [
              {
                id: "imp-sec-invalid",
                label: "Invalid rows",
                n: an.invalidCount,
              },
            ]
          : []),
      ]
    : [];
  const { active, jumpTo, navRef } = useJumpBar(sections[0]?.id);
  const nav =
    sections.length > 1 ? (
      <nav ref={navRef} className="imp-jump" aria-label="Jump to a section">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            className="small"
            aria-current={active === s.id ? "true" : undefined}
            onClick={() => jumpTo(s.id)}
          >
            {s.label}
            {s.n != null && (
              <span className="imp-jump-n">{s.n.toLocaleString("en-IN")}</span>
            )}
          </button>
        ))}
      </nav>
    ) : null;

  const actions =
    step === "map" && info ? (
      an ? (
        <>
          <button onClick={() => setAn(null)}>Back to columns</button>
          <button
            className="primary"
            disabled={busy || (newCount === 0 && updateCount === 0)}
            onClick={doImport}
          >
            {importLabel}
          </button>
        </>
      ) : (
        <>
          <button
            onClick={() => {
              setStep("source");
              setAn(null);
            }}
          >
            Choose another file
          </button>
          <button className="primary" disabled={busy} onClick={check}>
            Check file
          </button>
        </>
      )
    ) : null;

  return (
    <ImportShell
      title={`Import into ${masterName}`}
      closeLabel={step === "done" ? "Close" : "Cancel"}
      onClose={() => onClose(step === "done")}
      error={err}
      actions={actions}
    >
      {step === "source" && (
        <>
          <div className="card">
            <h3>From an Excel file</h3>
            <p className="muted">
              The sheet with the most compatible column names is chosen for you,
              and you can change it on the next screen. Title or blank rows
              above the column names are skipped automatically.
            </p>
            <button className="primary" disabled={busy} onClick={pickFile}>
              Choose Excel file…
            </button>
          </div>
          <div className="card">
            <h3>Paste from Excel</h3>
            <p className="muted">
              Copy cells in Excel (Ctrl+C) and paste here (Ctrl+V). Use this for
              a first load or to add a few accounts later.
            </p>
            <textarea
              className="pastebox"
              placeholder="Paste cells here…"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <p
              style={{
                marginTop: 8,
                display: "flex",
                gap: 16,
                alignItems: "center",
              }}
            >
              <label className="check">
                First row:{" "}
                <select
                  value={headerMode}
                  onChange={(e) => setHeaderMode(e.target.value as HeaderMode)}
                >
                  <option value="auto">Detect automatically</option>
                  <option value="yes">Has column names</option>
                  <option value="no">Is data (no names)</option>
                </select>
              </label>
              <button
                className="primary"
                disabled={busy || !text.trim()}
                onClick={usePaste}
              >
                Continue
              </button>
            </p>
            {headerMode === "no" && (
              <p className="muted">
                Without names, columns are read in this order:{" "}
                {["payee", "bank", "branch", "account_no", "ifsc", "remarks"]
                  .map((k) => labels[k as keyof Labels])
                  .join(", ")}
                .
              </p>
            )}
          </div>
        </>
      )}

      {step === "map" && info && (
        <>
          {!an ? (
            <div className="card">
              <h3>
                Match columns{" "}
                <small>
                  · {info.source} · {info.rowCount.toLocaleString("en-IN")} rows
                </small>
              </h3>
              <SheetPicker
                sheets={info.sheets}
                value={info.sheet}
                disabled={busy}
                onChange={changeSheet}
              />
              <MappingTable
                heading="Column in your data"
                headers={info.headers}
                mapping={mapping}
                onChange={changeMapping}
                fields={ACCOUNT_KEYS.map((k) => ({ key: k, label: labels[k] }))}
                custom={info.customFields}
                allowNew
              />

            </div>
          ) : (
            <div className="imp-line">
              <span>
                <b>{info.source}</b> · {info.rowCount.toLocaleString("en-IN")}{" "}
                rows · {mapping.filter(Boolean).length} of {info.headers.length}{" "}
                columns mapped
              </span>
            </div>
          )}

          {an && (
            <div className="imp-review">
                <div className="chips">
                  <span className={an.fresh > 0 ? "chip ok" : "chip"}>
                    {an.fresh} new {an.fresh === 1 ? "account" : "accounts"}
                  </span>
                  {an.existing > 0 && (
                    <span className="chip">
                      {an.existing} already in {masterName} ·{" "}
                      {an.existing > an.unchanged
                        ? `${an.existing - an.unchanged} need a look`
                        : "no changes needed"}
                    </span>
                  )}
                  {an.promote > 0 && (
                    <span className="chip">
                      {an.promote} saved earlier as one-off — will be added to{" "}
                      {masterName}
                    </span>
                  )}
                  {an.similar > 0 && (
                    <span className="chip warn">
                      {an.similar} look like an account already saved
                    </span>
                  )}
                  {an.invalidCount > 0 && (
                    <span className="chip bad">
                      {an.invalidCount} invalid or without account no (skipped)
                    </span>
                  )}
                </div>
              {nav}
              {hasQuestions && (
              <div id="imp-sec-options" className="card imp-sec">
                <h3>Before you import</h3>
                <div className="imp-bar-row">
                  {an.existing > an.unchanged && (
                    <label className="acc-ctl">
                      <span>
                        {(an.existing - an.unchanged).toLocaleString("en-IN")}{" "}
                        saved account
                        {an.existing - an.unchanged === 1 ? " has" : "s have"}{" "}
                        different details in this file. What should we do?
                      </span>
                      <select
                        value={rule}
                        onChange={(e) =>
                          setRule(e.target.value as "keep" | "update")
                        }
                      >
                        <option value="keep">
                          Keep what is saved (recommended)
                        </option>
                        <option value="update">
                          Use the file's details (older transactions change too)
                        </option>
                      </select>
                    </label>
                  )}
                  {an.similar > 0 && (
                    <label className="acc-ctl">
                      <span>
                        {an.similar.toLocaleString("en-IN")} new account
                        {an.similar === 1 ? " looks" : "s look"} like an account
                        already saved. What should we do?
                      </span>
                      <select
                        value={simRule}
                        onChange={(e) =>
                          setSimRule(e.target.value as "add" | "skip")
                        }
                      >
                        <option value="skip">Skip them (recommended)</option>
                        <option value="add">Add them as new accounts</option>
                      </select>
                    </label>
                  )}
                  <span className="grow" />
                  {skipCount > 0 && (
                    <span className="muted">{skipCount} will be skipped</span>
                  )}
                </div>
              </div>
              )}

              <div id="imp-sec-accounts" className="imp-sec">
              <AccountConflictCard
                items={an.items.map((i) => ({
                  key: i.key,
                  account_no: i.account_no,
                  payee: i.payee,
                  rows: i.rows,
                  rowCount: i.rowCount,
                  decisionKey: !i.isNew && i.differs ? i.key : undefined,
                  reasons: i.reasons,
                  similarKey: i.similar ? i.key : undefined,
                  unverifiedKey: i.unverified ? i.key : undefined,
                  fields: i.fields,
                }))}
                rule={rule}
                similarRule={simRule}
                decisions={dec}
                onDecision={setDecision}
                choices={fc}
                onChoice={setChoice}
                title={`Accounts with different details (${an.items.length.toLocaleString("en-IN")})`}
                hint={`choose what to save in ${masterName}`}
                words={{ currentTag: `saved in ${masterName}` }}
              />
              </div>

                            {an.invalid.length > 0 && (
                <div id="imp-sec-invalid" className="card imp-sec">
                  <h3>
                    Invalid rows ({an.invalidCount.toLocaleString("en-IN")}){" "}
                    <small>· these will not be imported</small>
                  </h3>
                  <p className="muted">
                    Fix them in Excel and import the file again.
                  </p>
                  <div
                    style={{ maxHeight: 240, overflow: "auto", marginTop: 8 }}
                  >
                    <table className="maptable">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Issue</th>
                          <th>{labels.payee}</th>
                          <th>{labels.account_no}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {an.invalid.map((p) => (
                          <tr key={p.row}>
                            <td>{p.row}</td>
                            <td className="error">
                              <CaseText text={p.issues.join("; ")} />
                            </td>
                            <td>{p.values.payee}</td>
                            <td className="mono">{p.values.account_no}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {an.invalidCount > an.invalid.length && (
                    <p className="muted" style={{ marginTop: 6 }}>
                      Showing the first {an.invalid.length}.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {step === "done" && result && (
        <div className="card">
          <h3>Import finished</h3>
          <div className="chips">
            <span className="chip ok">{result.added} added</span>
            {result.updated > 0 && (
              <span className="chip">{result.updated} updated</span>
            )}
            <span className="chip">{result.unchanged} unchanged</span>
            {result.skipped > 0 && (
              <span className="chip">
                {result.skipped} skipped (looked like existing)
              </span>
            )}
            {result.invalid > 0 && (
              <span className="chip bad">{result.invalid} invalid skipped</span>
            )}
          </div>
          <p style={{ marginTop: 12 }}>
            <button className="primary" onClick={() => onClose(true)}>
              Back to {masterName}
            </button>
          </p>
        </div>
      )}

      {repeat?.alreadyImported && (
        <AskDialog
          title="Import this file again?"
          confirmLabel="Continue anyway"
          onResult={(ok) => {
            const i = repeat;
            setRepeat(null);
            if (ok && i) proceed(i);
            else {
              setInfo(null);
              setAn(null);
              setStep("source");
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
          <p>Continuing only adds or changes what is different.</p>
        </AskDialog>
      )}
    </ImportShell>
  );
}
