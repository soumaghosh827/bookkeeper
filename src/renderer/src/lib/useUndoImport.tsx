import { useCallback, useEffect, useState } from "react";
import type { TxUndoInfo } from "@shared/types";
import AskDialog from "@/components/AskDialog";
import Icon from "@/components/Icon";

type ToastFn = (text: string, o?: { tone?: "error" }) => void;

const n = (v: number) => v.toLocaleString("en-IN");
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** Id of the import whose strip was closed (pref is per unit). A newer import shows the strip again. */
const HIDE_PREF = "import_strip_hidden";
/** Tells the other tab's strip to re-read the pref, so both tabs agree at once. */
const HIDE_EVENT = "bk:import-strip";

/**
 * Undo for the latest import of either kind (one shared stack), used on the Accounts and Transactions tabs.
 * Returns the strip (shown under the toolbar), the confirm dialog, and ask() for the Import menu.
 * Uses the screen's own toast, so no second toast is stacked on top.
 */
export function useUndoImport({
  refreshKey,
  accountsName,
  onUndone,
  toast,
}: {
  refreshKey: number; // changes whenever imports or data change, so it re-checks
  accountsName: string; // the user's own name for the accounts tab
  onUndone: () => void; // reload the screens after an undo
  toast: ToastFn;
}) {
  const [info, setInfo] = useState<TxUndoInfo | null>(null);
  const [hiddenId, setHiddenId] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadHidden = useCallback(async () => {
    setHiddenId(Number(await window.api.prefs.get(HIDE_PREF)) || 0);
  }, []);
  const load = useCallback(async () => {
    const [i] = await Promise.all([window.api.txImport.undoInfo(), loadHidden()]);
    setInfo(i);
  }, [loadHidden]);

  useEffect(() => {
    load();
  }, [refreshKey, load]);
  useEffect(() => {
    window.addEventListener(HIDE_EVENT, loadHidden);
    return () => window.removeEventListener(HIDE_EVENT, loadHidden);
  }, [loadHidden]);

  const hideUpTo = useCallback(async (id: number) => {
    setHiddenId(id);
    await window.api.prefs.set(HIDE_PREF, String(id));
    window.dispatchEvent(new Event(HIDE_EVENT));
  }, []);

  const ask = useCallback(() => {
    if (!info) return;
    if (!info.canUndo)
      return toast(
        `${n(info.inReports)} imported transactions are already in saved reports, so this import can no longer be undone`,
        { tone: "error" },
      );
    setOpen(true);
  }, [info, toast]);

  async function doUndo() {
    if (!info || busy) return;
    setOpen(false);
    setBusy(true);
    try {
      const r = await window.api.txImport.undoLast();
      if (!r.ok) return toast(r.error ?? "Could not undo", { tone: "error" });
      const d = r.data!;
      toast(
        (info.kind === "master"
          ? `Import undone: ${n(d.accountsRemoved)} accounts removed`
          : `Import undone: ${n(d.transactions)} transactions removed`) +
          (d.reverted ? ` · ${n(d.reverted)} ${accountsName} entries restored` : "") +
          (d.accountsKept ? ` · ${n(d.accountsKept)} kept because transactions use them` : "") +
          (d.revertSkipped
            ? ` · ${n(d.revertSkipped)} ${accountsName} edits kept because you changed them since`
            : ""),
      );
      await hideUpTo(info.id); // the older import underneath stays quiet (still undoable from the Import menu)
      onUndone();
      load();
    } finally {
      setBusy(false);
    }
  }

  const summary = !info
    ? ""
    : info.kind === "master"
      ? `${n(info.newAccounts)} new accounts`
      : `${n(info.transactions)} transactions` +
        (info.newAccounts ? ` · ${n(info.newAccounts)} new accounts` : "");

  const strip =
    info && info.id > hiddenId ? (
      <div className={`impstrip${info.canUndo ? "" : " locked"}`} role="status">
        <Icon name="import" />
        <span className="impstrip-text">
          Last import: <b>{info.file_name}</b> · {when(info.created_at)} · {summary}
          {!info.canUndo && (
            <span className="impstrip-why">
              {" "}
              · cannot be undone: {n(info.inReports)} are in saved reports
            </span>
          )}
        </span>
        {info.canUndo && (
          <button className="danger small" disabled={busy} onClick={ask}>
            <Icon name="undo" />
            Undo this import
          </button>
        )}
        <button
          className="ghost icon small"
          title="Hide. Undo stays in the Import menu."
          aria-label="Hide"
          onClick={() => hideUpTo(info.id)}
        >
          <Icon name="close" />
        </button>
      </div>
    ) : null;

  const dialog =
    open && info ? (
      <AskDialog
        title="Undo the last import?"
        danger
        confirmLabel="Undo import"
        onResult={(ok) => (ok ? doUndo() : setOpen(false))}
      >
        <p>
          <strong>{info.file_name}</strong> · imported {when(info.created_at)}
        </p>
        {info.kind === "master" ? (
          <p>
            This removes the {n(info.newAccounts)} accounts it created (any that
            transactions use are kept) and restores the {accountsName} details it
            changed.
          </p>
        ) : (
          <>
            <p>
              This deletes <b>{n(info.transactions)}</b> imported transactions
              {info.newAccounts
                ? ` and the ${n(info.newAccounts)} accounts it created`
                : ""}
              , and restores any {accountsName} details the import changed.
            </p>
            {info.edited > 0 && (
              <div className="notice">
                {info.edited} of these transactions were edited after the import
                (for example a UTR was added). Those edits will be lost too.
              </div>
            )}
          </>
        )}
      </AskDialog>
    ) : null;

  return { info, ask, busy, strip, dialog, when };
}