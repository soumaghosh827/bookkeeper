import { useId } from "react";
import type { AccField, FieldConflict } from "@shared/types";
import { CASE_SHORT, caseLabel, type CaseCode } from "@shared/importCases";

export interface AccountCardItem {
  key: string; // key used for field choices and decisions (account number, or "#<row>")
  account_no: string;
  payee: string;
  rows: number[];
  rowCount: number;
  decisionKey?: string; // set when the account already exists and differs: shows the keep/update dropdown
  note?: string; // old style "Matches:" line, used until the transactions flow is moved to reasons
  reasons?: { code: CaseCode; text: string }[]; // why this card is here
  similarKey?: string; // set for a new account that looks like an existing one: shows the add/skip dropdown
  unverifiedKey?: string; // set for a new account with an unverified 16+ digit number: shows the use/skip dropdown
  fields: FieldConflict[];
}
type Choices = Record<string, Partial<Record<AccField, string>>>;

/** Screen words for the saved-account dropdown and the option lines. Same words on both import screens. */
export interface CardWords {
  saved: string; // label of the keep/update dropdown
  followRule: (rule: string) => string; // first option: do the same as the choice at the top
  keep: string;
  update: string;
  currentTag: string; // pill on the value that is saved now, e.g. "saved in Master"
  saveRow: string; // label of the summary row
}

const MASTER_WORDS: CardWords = {
  saved: "For this account:",
  followRule: (rule) =>
    `Same as above (${rule === "update" ? "use file" : "keep saved"})`,
  keep: "Keep what is saved",
  update: "Use the file's details",
  currentTag: "saved",
  saveRow: "We will save:",
};

interface Props {
  items: AccountCardItem[];
  rule: string; // bulk choice for existing accounts: "update" = the file wins, anything else = keep what is stored
  similarRule?: string; // bulk default for "looks like existing" accounts: "add" or "skip"
  decisions: Record<string, string>;
  onDecision: (decisionKey: string, value: string) => void;
  choices: Choices; // explicit picks only
  onChoice: (key: string, field: AccField, value: string) => void; // "" clears the pick
  title: string;
  hint?: string;
  maxItems?: number;
  words?: Partial<CardWords>;
}

const nk = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase(); // same equality the backend uses
const topOf = (f: FieldConflict) => {
  const file = f.candidates
    .filter((c) => c.source === "file")
    .sort((a, b) => b.count - a.count);
  return file.length > 1 && file[0].count > file[1].count
    ? file[0].value
    : null;
};

export default function AccountConflictCard({
  items,
  rule,
  similarRule = "skip",
  decisions,
  onDecision,
  choices,
  onChoice,
  title,
  hint,
  maxItems = 100,
  words,
}: Props) {
  const uid = useId(); // keeps this card's radio groups apart from any other card open at the same time (Master and Transactions imports)
  if (!items.length) return null;
  const w: CardWords = { ...MASTER_WORDS, ...words };

  // what the account keeps if the user touches nothing
  const defaultOf = (g: AccountCardItem, f: FieldConflict) =>
    g.decisionKey && (decisions[g.decisionKey] ?? rule) !== "update"
      ? f.current
      : f.defaultValue;
  const chosenOf = (g: AccountCardItem, f: FieldConflict) =>
    choices[g.key]?.[f.field] ?? defaultOf(g, f);
  const pickValue = (g: AccountCardItem, f: FieldConflict, v: string) =>
    onChoice(g.key, f.field, nk(v) === nk(defaultOf(g, f)) ? "" : v); // only real deviations are stored

  type Cand = FieldConflict["candidates"][number];
  // the value that is stored in the app now
  const isSaved = (f: FieldConflict, c: Cand) =>
    c.source === "master" || (!!f.current && nk(c.value) === nk(f.current));
  // grey note after the value: how many file rows carry it, and whether it clearly leads
  const candNote = (f: FieldConflict, c: Cand) => {
    const parts: string[] = [];
    if (c.source === "file")
      parts.push(`${c.count} row${c.count > 1 ? "s" : ""}`);
    if (c.value === topOf(f)) parts.push("most common");
    return parts.length ? `(${parts.join(" · ")})` : "";
  };
  // row numbers are only needed to look something up in Excel, so they show on hover
  const rowsTitle = (c: Cand) =>
    c.source === "file" && c.rows.length
      ? `Rows in your file: ${c.rows.join(", ")}${c.count > c.rows.length ? " …" : ""}`
      : undefined;
  // default option first, then most-used first (ties keep their order), so the default always sits in the same place
  const ordered = (g: AccountCardItem, f: FieldConflict) => {
    const def = defaultOf(g, f);
    const rank = (c: Cand) => (nk(c.value) === nk(def) ? 1 : 0);
    return [...f.candidates].sort(
      (a, b) => rank(b) - rank(a) || b.count - a.count,
    );
  };

  return (
    <div className="acc-card">
      <h3>
        {title} {hint && <small>· {hint}</small>}
      </h3>
      <div className="acc-list">
        {items.slice(0, maxItems).map((g) => {
          // "differs from saved" and "rows disagree" are already clear from the options below; only the other reasons need a line
          const notes = (g.reasons ?? []).filter(
            (r) => r.code !== "A01" && r.code !== "A02",
          );
          return (
            <div key={g.key} className="acc-block">
              <div className="acc-head">
                <div className="acc-id">
                  <b className="mono acc-no">
                    {g.account_no || "(no account no)"}
                  </b>
                  <span className="acc-payee" title={g.payee}>
                    {g.payee}
                  </span>
                  <span
                    className="acc-rows"
                    title={`Rows in your file: ${g.rows.slice(0, 20).join(", ")}${g.rowCount > 20 ? " …" : ""}`}
                  >
                    {g.rowCount} {g.rowCount === 1 ? "row" : "rows"}
                  </span>
                </div>
                {g.decisionKey && (
                  <label className="acc-ctl">
                    <span>{w.saved}</span>
                    <select
                      value={decisions[g.decisionKey] ?? ""}
                      onChange={(ev) =>
                        onDecision(g.decisionKey!, ev.target.value)
                      }
                    >
                      <option value="">{w.followRule(rule)}</option>
                      <option value="keep">{w.keep}</option>
                      <option value="update">{w.update}</option>
                    </select>
                  </label>
                )}
                {g.unverifiedKey && (
                  <label className="acc-ctl">
                    <span>Long number:</span>
                    <select
                      value={decisions[g.unverifiedKey] ?? ""}
                      onChange={(ev) =>
                        onDecision(g.unverifiedKey!, ev.target.value)
                      }
                    >
                      <option value="">Skip until checked</option>
                      <option value="add">Use as shown</option>
                    </select>
                  </label>
                )}
                {g.similarKey && !g.unverifiedKey && (
                  <label className="acc-ctl">
                    <span>{w.saved}</span>
                    <select
                      value={decisions[g.similarKey] ?? ""}
                      onChange={(ev) =>
                        onDecision(g.similarKey!, ev.target.value)
                      }
                    >
                      <option value="">
                        Same as above ({similarRule === "add" ? "add" : "skip"})
                      </option>
                      <option value="add">Add as new</option>
                      <option value="skip">Skip</option>
                    </select>
                  </label>
                )}
              </div>
              {notes.map((r) => (
                <div key={r.code} className="acc-note">
                  <b>{CASE_SHORT[r.code] ?? caseLabel(r.code)}.</b> {r.text}
                </div>
              ))}
              {!g.reasons?.length && g.note && (
                <div className="acc-note">Matches: {g.note}</div>
              )}
              {g.fields.map((f) => (
                <div key={f.field} className="acc-field">
                  <span className="acc-field-label">{f.label}</span>
                  <div
                    className="acc-opts"
                    role="radiogroup"
                    aria-label={`${f.label}, account ${g.account_no || "no number"}`}
                  >
                    {defaultOf(g, f) === "" && (
                      <label>
                        <input
                          type="radio"
                          name={`${uid}:${g.key}:${f.field}`}
                          checked={chosenOf(g, f) === ""}
                          onChange={() => onChoice(g.key, f.field, "")}
                        />{" "}
                        (empty)
                      </label>
                    )}
                    {ordered(g, f).map((c) => (
                      <label key={c.source + c.value}>
                        <input
                          type="radio"
                          name={`${uid}:${g.key}:${f.field}`}
                          checked={nk(chosenOf(g, f)) === nk(c.value)}
                          onChange={() => pickValue(g, f, c.value)}
                        />
                        <span>
                          {c.value}{" "}
                          {isSaved(f, c) && (
                            <small className="acc-saved">{w.currentTag}</small>
                          )}{" "}
                          <small className="muted" title={rowsTitle(c)}>
                            {candNote(f, c)}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              {g.fields.length > 0 && (
                <div className="acc-save">
                  <span>{w.saveRow}</span>
                  {g.fields.map((f) => (
                    <span key={f.field} className="acc-save-item">
                      <span className="muted">{f.label}</span>
                      <b>{chosenOf(g, f) || "(empty)"}</b>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {items.length > maxItems && (
        <p className="muted" style={{ marginTop: 6 }}>
          Showing the first {maxItems} of {items.length.toLocaleString("en-IN")}
          . The rest follow the choice above.
        </p>
      )}
    </div>
  );
}