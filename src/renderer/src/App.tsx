import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_LABELS,
  type AppState,
  type Labels,
  type UnitInfo,
} from "@shared/types";
import AuthScreen from "./screens/AuthScreen";
import EntryScreen from "./screens/EntryScreen";
import MasterScreen from "./screens/MasterScreen";
import TransactionsScreen from "./screens/TransactionsScreen";
import TemplatesScreen from "./screens/TemplatesScreen";
import SettingsScreen from "./screens/SettingsScreen";
import NameDialog from "./components/NameDialog";
import { Toast, useToast } from "./components/Toast";
import {
  applyTheme,
  applyThemeHint,
  readThemeHint,
  saveThemeHint,
} from "./lib/theme";
import Icon, { type IconName } from "./components/Icon";
import AskDialog from "./components/AskDialog";
import ReportsScreen from "./screens/ReportsScreen";

type Tab =
  | "entry"
  | "master"
  | "transactions"
  | "templates"
  | "reports"
  | "settings";

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<Tab>("entry");
  const [labels, setLabels] = useState<Labels>(DEFAULT_LABELS);
  const [masterName, setMasterName] = useState("Master");
  const [theme, setTheme] = useState("light");
  const [density, setDensity] = useState("comfortable");
  const [useCheque, setUseCheque] = useState(false); // per unit: "Use cheque number" switch
  const [count, setCount] = useState(0);
  const [unit, setUnit] = useState<UnitInfo | null>(null); // the open unit
  const [masterV, setMasterV] = useState(0); // bumps when master data changes -> other screens re-read
  const [txV, setTxV] = useState(0); // bumps when transactions / the report list change
  const [renameMaster, setRenameMaster] = useState(false);
  const [tplDirty, setTplDirty] = useState(false); // Templates screen has unsaved edits
  const [pendingTab, setPendingTab] = useState<Tab | null>(null); // tab waiting for "discard?" answer
  const { toast, show, hide } = useToast();

  // DEV ONLY: fire toasts from DevTools, e.g. bkToast("Saved") or bkToast("Bad", { tone: "error" })
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { bkToast?: typeof show };
    w.bkToast = show;
    return () => {
      delete w.bkToast;
    };
  }, [show]);

  const bumpMaster = useCallback(() => setMasterV((v) => v + 1), []);
  const bumpTx = useCallback(() => setTxV((v) => v + 1), []);

  const goTab = useCallback(
    (t: Tab) => {
      if (tab === "templates" && t !== "templates" && tplDirty)
        setPendingTab(t);
      else setTab(t);
    },
    [tab, tplDirty],
  );

  useEffect(() => {
    window.api.vault.state().then(setState);
  }, []);

  const loadSettings = useCallback(async () => {
    setLabels(await window.api.labels.get());
    const [mn, th, de, uc] = await Promise.all([
      window.api.prefs.get("master_name"),
      window.api.prefs.get("theme"),
      window.api.prefs.get("density"),
      window.api.prefs.get("use_cheque"),
    ]);
    setUseCheque(uc === "1");
    setMasterName(mn || "Master"); // per unit: a unit without a custom name shows the default
    const t = readThemeHint() ?? th ?? "light"; // app-wide: the saved hint wins, the unit pref is only a first-run fallback
    setTheme(t);
    setDensity(de ?? "comfortable");
    applyTheme(t, de);
    saveThemeHint(t);
  }, []);
  const loadUnit = useCallback(async () => {
    setUnit(await window.api.units.current());
  }, []);
  useEffect(() => {
    if (state === "unlocked") {
      loadSettings();
      loadUnit();
    }
  }, [state, loadSettings, loadUnit]);

  // Ctrl+1..6 switches tabs (same order as the tab buttons)
  useEffect(() => {
    if (state !== "unlocked") return;
    const tabs: Tab[] = [
      "entry",
      "master",
      "transactions",
      "reports",
      "templates",
      "settings",
    ];
    const f = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        /^[1-6]$/.test(e.key)
      ) {
        e.preventDefault();
        goTab(tabs[+e.key - 1]);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [state, goTab]);

  const [epoch, setEpoch] = useState(0); // goes up on every unit switch: remounts all screens, so nothing leaks between units
  const [unitMenu, setUnitMenu] = useState(false);
  const [unitList, setUnitList] = useState<UnitInfo[]>([]);
  const [pendingUnit, setPendingUnit] = useState<UnitInfo | null>(null); // waiting for the "discard?" answer
  const [entryTyped, setEntryTyped] = useState(false); // text typed on Entry
  const [masterBusy, setMasterBusy] = useState(false); // an import is open on the accounts tab
  const [txBusy, setTxBusy] = useState(false); // an import is open on Transactions
  const [flash, setFlash] = useState(false);

  // sliding bar under the active tab: measure it, then move the bar
  const navRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const lastTab = useRef<Tab | null>(null);
  useLayoutEffect(() => {
    if (state !== "unlocked") {
      lastTab.current = null; // next unlock places the bar without sliding
      return;
    }
    const nav = navRef.current;
    const bar = barRef.current;
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !bar || !el) return;
    // slide only when the tab changed; other moves (unit chip, tab name, badge) jump
    const slide = lastTab.current !== null && lastTab.current !== tab;
    lastTab.current = tab;
    bar.classList.toggle("still", !slide);
    bar.style.width = `${el.offsetWidth}px`;
    bar.style.transform = `translateX(${el.offsetLeft}px)`;
  }, [state, tab, masterName, unit, count, density, epoch, labels]);

  const openUnitMenu = async () => {
    setUnitList((await window.api.units.list()).units);
    setUnitMenu(true);
  };
  async function doSwitch(u: UnitInfo) {
    const r = await window.api.units.switchTo(u.id);
    if (!r.ok) {
      show(r.error ?? "Could not switch unit", { tone: "error" });
      return;
    }
    await loadSettings(); // labels, tab name and theme of the new unit
    setUnit(r.data!);
    setEpoch((e) => e + 1);
    setCount(0);
    setTplDirty(false);
    setPendingTab(null);
    setRenameMaster(false);
    setEntryTyped(false);
    setMasterBusy(false);
    setTxBusy(false);
    show(`Switched to ${r.data!.display}`);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 1200);
  }
  const chooseUnit = (u: UnitInfo) => {
    setUnitMenu(false);
    if (u.id === unit?.id) return;
    if (tplDirty || entryTyped || masterBusy || txBusy) setPendingUnit(u);
    else doSwitch(u);
  };

  const changeTheme = (t: string, d: string) => {
    setTheme(t);
    setDensity(d);
    applyTheme(t, d);
    saveThemeHint(t); // theme is app-wide: no per-unit save
    window.api.prefs.set("density", d);
  };
  const changeMasterName = async (n: string) => {
    const r = await window.api.prefs.set("master_name", n);
    if (r.ok) setMasterName(n);
  };
  const changeUseCheque = async (on: boolean) => {
    const r = await window.api.prefs.set("use_cheque", on ? "1" : "0");
    if (r.ok) setUseCheque(on);
  };
  const lock = async () => {
    await window.api.vault.lock();
    applyThemeHint();
    setState("locked");
    setTab("entry");
    setCount(0);
    setUnit(null);
    setTplDirty(false);
    setPendingTab(null);
  };

  if (state === null) return null;
  if (state !== "unlocked")
    return <AuthScreen state={state} onDone={() => setState("unlocked")} />;

  const both = masterV + txV;
  const addToList = async (uids: string[]) => {
    const r = await window.api.preview.add(uids);
    bumpTx();
    setTab("entry");
    if (r.ok)
      show(
        r.data!.added < uids.length
          ? `${r.data!.added} added (${uids.length - r.data!.added} already in the list)`
          : `${uids.length} added to the report list`,
      );
  };
  const TABS: [Tab, string, IconName][] = [
    ["entry", "Entry", "entry"],
    ["master", masterName, "accounts"],
    ["transactions", "Transactions", "transactions"],
    ["reports", "Reports", "reports"],
    ["templates", "Templates", "templates"],
    ["settings", "Settings", "settings"],
  ];

  return (
    <div className="app">
      <nav className="nav" aria-label="Main" ref={navRef}>
        {unit && (
          <div className="unit-wrap">
            <button
              className={`nav-unit${flash ? " flash" : ""}`}
              title={`Working in ${unit.display} · click to switch unit`}
              aria-label={`Active unit: ${unit.display}. Switch unit`}
              aria-haspopup="menu"
              aria-expanded={unitMenu}
              onClick={openUnitMenu}
            >
              <b>{unit.name}</b>
              {unit.label && <span className="lbl">{unit.label}</span>}
              <Icon name="down" className="ic-inline" />
            </button>
            {unitMenu && (
              <>
                <div className="popback" onClick={() => setUnitMenu(false)} />
                <div className="popover unit-menu" role="menu">
                  {unitList.map((u) => (
                    <button
                      key={u.id}
                      className="ghost menu-item"
                      role="menuitemradio"
                      aria-checked={u.id === unit.id}
                      onClick={() => chooseUnit(u)}
                    >
                      <span>
                        {u.id === unit.id && (
                          <Icon name="check" className="ic-inline" />
                        )}{" "}
                        <b>{u.name}</b>
                      </span>
                      {u.label && <small className="muted">{u.label}</small>}
                    </button>
                  ))}
                  {unitList.length < 2 && (
                    <small className="muted unit-hint">
                      Add more units in Settings.
                    </small>
                  )}
                </div>
              </>
            )}
          </div>
        )}
        {TABS.map(([id, label, icon], i) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-current={tab === id ? "page" : undefined}
            title={`${label} (Ctrl+${i + 1})${id === "master" ? " · double-click to rename" : ""}`}
            onClick={() => goTab(id)}
            onDoubleClick={
              id === "master" ? () => setRenameMaster(true) : undefined
            }
          >
            <Icon name={icon} />
            {label}
            {id === "entry" && count > 0 && (
              <span className="badge" key={count}>
                {count}
              </span>
            )}
          </button>
        ))}
        <span className="nav-slider still" ref={barRef} aria-hidden="true" />
        <span className="spacer" />
        <button
          className="nav-theme"
          onClick={() => changeTheme(theme === "dark" ? "light" : "dark", density)}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} />
        </button>
        <button className="end" onClick={lock} title="Lock the app">
          <Icon name="lock" />
          Lock
        </button>
      </nav>

      <main className="main" key={epoch}>
        {/* Entry, master and transactions stay mounted so drafts, filters and scroll positions survive tab switches */}
        <section className="screen" hidden={tab !== "entry"}>
          <EntryScreen
            labels={labels}
            active={tab === "entry"}
            useCheque={useCheque}
            onUseCheque={changeUseCheque}
            refreshKey={both}
            onTxChanged={bumpTx}
            onMasterChanged={bumpMaster}
            onCount={setCount}
            onDraftChange={setEntryTyped}
          />
        </section>
        <section className="screen" hidden={tab !== "master"}>
          <MasterScreen
            labels={labels}
            title={masterName}
            refreshKey={masterV}
            onChanged={bumpMaster}
            onTxChanged={bumpTx}
            undoKey={both}
            onBusyChange={setMasterBusy}
          />
        </section>
        <section className="screen" hidden={tab !== "transactions"}>
          <TransactionsScreen
            labels={labels}
            masterName={masterName}
            refreshKey={both}
            onAddToList={addToList}
            onChanged={bumpTx}
            onMasterChanged={bumpMaster}
            onBusyChange={setTxBusy}
          />
        </section>
        <section className="screen" hidden={tab !== "reports"}>
          <ReportsScreen refreshKey={txV} useCheque={useCheque} labels={labels} />
        </section>
        {tab === "templates" && (
          <section className="screen">
            <TemplatesScreen
              onChanged={bumpTx}
              onDirtyChange={setTplDirty}
              useCheque={useCheque}
              onUseCheque={changeUseCheque}
            />
          </section>
        )}
        {tab === "settings" && (
          <section className="screen">
            <SettingsScreen
              labels={labels}
              masterName={masterName}
              theme={theme}
              density={density}
              onLabels={async () => {
                setLabels(await window.api.labels.get());
              }}
              onMasterName={changeMasterName}
              onTheme={changeTheme}
              useCheque={useCheque}
              onUseCheque={changeUseCheque}
              onUnitChanged={loadUnit}
              onColumnsChanged={() => {
                bumpMaster();
                bumpTx();
              }}
            />
          </section>
        )}
      </main>

      {renameMaster && (
        <NameDialog
          title="Rename this tab"
          initial={masterName}
          onClose={() => setRenameMaster(false)}
          onSubmit={async (n) => {
            if (!n.trim()) return "Name cannot be empty";
            await changeMasterName(n.trim());
            return null;
          }}
        />
      )}

      {pendingTab && (
        <AskDialog
          title="Discard unsaved changes?"
          danger
          confirmLabel="Discard"
          onResult={(ok) => {
            const t = pendingTab;
            setPendingTab(null);
            if (ok) setTab(t);
          }}
        >
          <p className="muted">
            This template has changes that are not saved. Continuing will lose
            them.
          </p>
        </AskDialog>
      )}

      {pendingUnit && (
        <AskDialog
          title="Switch unit?"
          danger
          confirmLabel="Switch"
          onResult={(ok) => {
            const u = pendingUnit;
            setPendingUnit(null);
            if (ok) doSwitch(u);
          }}
        >
          <p className="muted">
            Switching to {pendingUnit.display} will lose:
          </p>
          <ul className="muted">
            {tplDirty && <li>Template changes that are not saved</li>}
            {entryTyped && <li>Text you typed on Entry</li>}
            {(masterBusy || txBusy) && <li>An import that is not finished</li>}
          </ul>
        </AskDialog>
      )}

      <Toast t={toast} onClose={hide} />
    </div>
  );
}
