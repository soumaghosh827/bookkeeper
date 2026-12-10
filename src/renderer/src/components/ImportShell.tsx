import type { ReactNode } from "react";

/**
 * The frame of every import screen (Accounts and Transactions): title bar with Cancel/Close, content, error line.
 */
export default function ImportShell({
  title,
  closeLabel = "Cancel",
  onClose,
  busy = false,
  error = "",
  actions,
  children,
}: {
  title: string;
  closeLabel?: string;
  onClose: () => void;
  busy?: boolean;
  error?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="import">
      <div className="toolbar">
        <h2>{title}</h2>
        <span className="grow" />
        {actions}
        <button disabled={busy} onClick={onClose}>
          {closeLabel}
        </button>
      </div>
      {children}
      {error && <p className="error">{error}</p>}
    </div>
  );
}