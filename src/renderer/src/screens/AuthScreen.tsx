import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppState, UnitInfo } from "@shared/types";
import logo from "../assets/logo.svg";
import Icon from "../components/Icon";
import { applyTheme, saveThemeHint } from "../lib/theme";

type Mode = "main" | "recover" | "show-key";

/** Corner toggle. Before unlock only the theme hint can be saved (no unit is open yet). */
function ThemeToggle() {
  const [dark, setDark] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  const flip = () => {
    const t = dark ? "light" : "dark";
    applyTheme(t, document.documentElement.dataset.density);
    saveThemeHint(t);
    setDark(!dark);
  };
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      className="login-theme"
      onClick={flip}
      title={label}
      aria-label={label}
    >
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}

function LoginShell({
  children,
  shake = false,
  onShakeEnd,
}: {
  children: ReactNode;
  shake?: boolean;
  onShakeEnd?: () => void;
}) {
  return (
    <div className="login">
      <ThemeToggle />
      <div
        className={`login-card${shake ? " shake" : ""}`}
        onAnimationEnd={onShakeEnd}
      >
        <header className="login-head">
          <img className="login-logo" src={logo} alt="" />
          <div>
            <h1>BookKeeper</h1>
            <p>Enter. Preview. Record. Report.</p>
          </div>
        </header>
        {children}
      </div>
      <p className="login-foot">
        <Icon name="lock" className="ic-inline" />
        Encrypted and kept only on this computer · Version {__APP_VERSION__}
      </p>
    </div>
  );
}

export default function AuthScreen({
  state,
  onDone,
}: {
  state: AppState;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<Mode>("main");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [rk, setRk] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [caps, setCaps] = useState(false);
  const creating = state === "no-vault";
  const [unitName, setUnitName] = useState("Unit 1");
  const [unitList, setUnitList] = useState<UnitInfo[]>([]);
  const [unitId, setUnitId] = useState("");
  const pwRef = useRef<HTMLInputElement>(null);

  // The unit list is readable before unlock, so the picker can show names.
  useEffect(() => {
    if (creating) return;
    window.api.units.list().then(({ units, lastUsedId }) => {
      setUnitList(units);
      setUnitId(lastUsedId ?? units[0]?.id ?? "");
    });
  }, [creating]);

  /** Wrong password: message in the fixed slot, gentle shake, field cleared and focused. */
  function fail(msg: string) {
    setErr(msg);
    setShake(true);
    setPw("");
    requestAnimationFrame(() => pwRef.current?.focus());
  }

  async function submit() {
    if (busy) return;
    setErr("");
    setBusy(true);
    try {
      if (creating) {
        if (pw !== pw2) return setErr("Passwords do not match");
        const r = await window.api.vault.create(pw, unitName);
        if (!r.ok) return setErr(r.error ?? "Could not create");
        setRecoveryKey(r.data!.recoveryKey);
        setMode("show-key");
      } else if (mode === "recover") {
        if (!unitId) return setErr("No unit found");
        if (pw !== pw2) return setErr("Passwords do not match");
        const r = await window.api.vault.unlockWithRecoveryKey(unitId, rk, pw);
        r.ok ? onDone() : fail(r.error ?? "Could not reset");
      } else {
        if (!unitId) return setErr("No unit found");
        const r = await window.api.vault.unlock(unitId, pw);
        r.ok ? onDone() : fail(r.error ?? "Wrong password");
      }
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the key is still selectable on screen */
    }
  }

  // Shown once after setup. The key cannot be skipped.
  if (mode === "show-key") {
    return (
      <LoginShell>
        <h2 className="login-title">Save your recovery key</h2>
        <p className="muted">
          This is the only way back in if you forget your password. Write it
          down or print it and keep it somewhere safe.
        </p>
        <p className="rk">{recoveryKey}</p>
        <div className="login-keyacts">
          <button type="button" onClick={copyKey}>
            {copied && <Icon name="check" />}
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={() => window.print()}>
            Print
          </button>
        </div>
        <label className="check login-saved">
          <input
            type="checkbox"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          I have saved my recovery key
        </label>
        <button className="primary login-go" disabled={!saved} onClick={onDone}>
          Continue
        </button>
      </LoginShell>
    );
  }

  const msg = err || (caps ? "Caps Lock is on" : "");
  const goLabel = busy
    ? creating
      ? "Creating…"
      : "Unlocking…"
    : creating
      ? "Create"
      : mode === "recover"
        ? "Reset & unlock"
        : "Unlock";

  return (
    <LoginShell shake={shake} onShakeEnd={() => setShake(false)}>
      {creating ? (
        <>
          <h2 className="login-title">Create a password</h2>
          <p className="muted">
            Minimum 8 characters. Your data is locked with it and never leaves
            this computer.
          </p>
        </>
      ) : mode === "recover" ? (
        <h2 className="login-title">Reset your password</h2>
      ) : null}

      {creating && (
        <div className="field">
          <label>Unit name (you can add more units later in Settings)</label>
          <input
            value={unitName}
            maxLength={40}
            onChange={(e) => setUnitName(e.target.value)}
          />
        </div>
      )}

      {!creating && unitList.length > 0 && (
        <div className="field">
          <label htmlFor="login-unit">Unit</label>
          {unitList.length > 1 ? (
            <div className="login-unit" title="Choose the unit to open">
              <span className="dot" aria-hidden="true" />
              <select
                id="login-unit"
                value={unitId}
                onChange={(e) => {
                  setUnitId(e.target.value);
                  setErr("");
                  pwRef.current?.focus();
                }}
              >
                {unitList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.display}
                  </option>
                ))}
              </select>
              <Icon name="down" />
            </div>
          ) : (
            <div className="login-unit is-static">
              <span className="dot" aria-hidden="true" />
              <span className="unit-name">{unitList[0].display}</span>
            </div>
          )}
        </div>
      )}

      {mode === "recover" && (
        <div className="field">
          <label htmlFor="login-rk">Recovery key</label>
          <input
            id="login-rk"
            autoFocus
            value={rk}
            onChange={(e) => {
              setRk(e.target.value);
              if (err) setErr("");
            }}
            className="mono"
          />
        </div>
      )}

      <div className="field">
        <div className="login-label">
          <label htmlFor="login-pw">
            {mode === "recover" ? "New password" : "Password"}
          </label>
          {!creating && mode === "main" && (
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                setErr("");
                setMode("recover");
              }}
            >
              Forgot password?
            </a>
          )}
        </div>
        <div className="pw-wrap">
          <input
            id="login-pw"
            ref={pwRef}
            type={showPw ? "text" : "password"}
            autoFocus={mode === "main"}
            className={err && mode === "main" ? "bad" : undefined}
            value={pw}
            onChange={(e) => {
              setPw(e.target.value);
              if (err) setErr("");
            }}
            onKeyDown={(e) => {
              setCaps(e.getModifierState("CapsLock"));
              if (e.key === "Enter" && !creating && mode === "main") submit();
            }}
            onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))}
            onBlur={() => setCaps(false)}
          />
          <button
            type="button"
            className="pw-eye"
            tabIndex={-1}
            aria-label={showPw ? "Hide password" : "Show password"}
            aria-pressed={showPw}
            onClick={() => setShowPw((v) => !v)}
          >
            <Icon name={showPw ? "eyeOff" : "eye"} />
          </button>
        </div>
      </div>

      {(creating || mode === "recover") && (
        <div className="field">
          <label htmlFor="login-pw2">Confirm password</label>
          <input
            id="login-pw2"
            type={showPw ? "text" : "password"}
            value={pw2}
            onChange={(e) => {
              setPw2(e.target.value);
              if (err) setErr("");
            }}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
      )}

      {/* fixed-height slot: errors and the Caps Lock note never move the layout */}
      <p className={`login-msg${err ? " is-err" : ""}`} aria-live="polite">
        {msg}
      </p>

      <button
        className="primary login-go"
        disabled={busy || !pw}
        onClick={submit}
      >
        {goLabel}
      </button>

      {mode === "recover" && (
        <p className="login-alt">
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setErr("");
              setMode("main");
            }}
          >
            Back to unlock
          </a>
        </p>
      )}
    </LoginShell>
  );
}