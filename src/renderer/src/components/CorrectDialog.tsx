import { useState, type ReactNode } from "react";
import { LOCK_DAYS, canCorrectFreely } from "@shared/rules";
import Modal from "./Modal";
import Field from "./Field";

export interface CorrectAuth {
  password?: string;
  reason?: string;
}
export type Changes = Record<string, unknown>;

export interface CorrectField {
  key: string;
  label: string;
  /** Stored value; the parsed input is compared against it to detect a change. */
  value: unknown;
  /** Text shown in the input. */
  text: string;
  /** Shown as "(was …)". */
  was: string;
  maxLength?: number;
  /** Defaults to trimming the text. */
  parse?: (text: string) => { value: unknown } | { error: string };
}

/** Where an error belongs: a field key, "reason", "password", or undefined = general (shown at the bottom). */
type ErrAt = string | undefined;

/** onSubmit returns: true = saved (close), false = user cancelled a confirmation (stay open), string = error to show. */
export default function CorrectDialog({
  title,
  noun,
  subject,
  createdAt,
  fields,
  onSubmit,
  onClose,
}: {
  title: string;
  noun: string;
  subject: ReactNode;
  createdAt: string;
  fields: CorrectField[];
  onSubmit: (changes: Changes, auth: CorrectAuth) => Promise<boolean | string>;
  onClose: () => void;
}) {
  const needsAuth = !canCorrectFreely(createdAt);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.text])),
  );
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [errAt, setErrAt] = useState<ErrAt>();
  const [busy, setBusy] = useState(false);

  const fail = (msg: string, at?: ErrAt) => {
    setErr(msg);
    setErrAt(at);
  };
  /** Error text for one place, or undefined. */
  const errFor = (at: string) => (err && errAt === at ? err : undefined);
  /** Typing in the field that has the error clears it. */
  const clearIf = (at: string) => {
    if (errAt === at) fail("");
  };

  async function go() {
    if (busy) return;
    const changes: Changes = {};
    for (const f of fields) {
      const t = texts[f.key] ?? "";
      const p = f.parse ? f.parse(t) : { value: t.trim() };
      if ("error" in p) return fail(p.error, f.key);
      if (p.value !== f.value) changes[f.key] = p.value;
    }
    if (!Object.keys(changes).length) return fail("Nothing has changed");
    if (needsAuth && !reason.trim()) return fail("Please give a reason", "reason");
    if (needsAuth && !password) return fail("Please enter your password", "password");
    setBusy(true);
    fail("");
    const r = await onSubmit(
      changes,
      needsAuth ? { password, reason: reason.trim() } : {},
    );
    setBusy(false);
    if (r === true) onClose();
    else if (typeof r === "string") fail(r);
  }
  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && go();

  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={go}>
            Save correction
          </button>
        </>
      }
    >
      <p>{subject}</p>
      {fields.map((f, i) => (
        <Field
          key={f.key}
          label={
            <>
              {f.label} <span className="muted">(was {f.was})</span>
            </>
          }
          error={errFor(f.key)}
        >
          <input
            autoFocus={i === 0}
            maxLength={f.maxLength}
            autoComplete="off"
            value={texts[f.key] ?? ""}
            onChange={(e) => {
              setTexts((t) => ({ ...t, [f.key]: e.target.value }));
              clearIf(f.key);
            }}
            onKeyDown={enter}
          />
        </Field>
      ))}
      {needsAuth && (
        <>
          <div className="notice" style={{ marginBottom: 8 }}>
            This {noun} is more than {LOCK_DAYS} days old. Enter a reason and
            your password. The change is recorded in its history.
          </div>
          <Field label="Reason" error={errFor("reason")}>
            <input
              maxLength={300}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                clearIf("reason");
              }}
              onKeyDown={enter}
            />
          </Field>
          <Field label="Password" error={errFor("password")}>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                clearIf("password");
              }}
              onKeyDown={enter}
            />
          </Field>
        </>
      )}
      {err && !errAt && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
    </Modal>
  );
}