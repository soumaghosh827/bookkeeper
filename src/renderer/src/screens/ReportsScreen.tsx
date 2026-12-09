import { Fragment, useEffect, useRef, useState } from "react";
import type { Labels, ReportItemRow, ReportListRow } from "@shared/types";
import { fmtDate, formatPaise, parseDate } from "@shared/format";
import Icon from "../components/Icon";

const PAGE = 50;

/** Saved reports, newest first. Search and dates run in the database, so a long history stays fast. */
export default function ReportsScreen({
  refreshKey,
  useCheque,
  labels,
}: {
  refreshKey: unknown;
  useCheque: boolean;
  labels: Labels;
}) {
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<ReportListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [items, setItems] = useState<ReportItemRow[] | null>(null); // null = loading
  const itemsSeq = useRef(0);
  // The report whose details are in the page. It stays there until its closing animation ends.
  const [shownId, setShownId] = useState<number | null>(null);
  const closing = shownId !== null && openId !== shownId;

  function toggle(id: number) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    const my = ++itemsSeq.current;
    setOpenId(id);
    setShownId(id);
    setItems(null);
    window.api.reports.items(id).then((r) => {
      if (my === itemsSeq.current) setItems(r); // ignore a reply for a row that was closed or replaced
    });
  }

  const fromIso = from.trim() ? parseDate(from.trim()) : "";
  const toIso = to.trim() ? parseDate(to.trim()) : "";
  const badFrom = !!from.trim() && !fromIso;
  const badTo = !!to.trim() && !toIso;
  const anyFilter = !!(q.trim() || from.trim() || to.trim());

  const query = (offset: number) =>
    window.api.reports.list({
      search: q.trim(),
      from: fromIso || "",
      to: toIso || "",
      limit: PAGE,
      offset,
    });

  // first page again when the search, a date or the data changes (short pause while typing)
  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    setOpenId(null);
    setShownId(null);
    const t = setTimeout(async () => {
      const p = await query(0);
      if (id !== seq.current) return; // a newer search already replaced this one
      setRows(p.rows);
      setTotal(p.total);
      setLoading(false);
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, fromIso, toIso, refreshKey]);

  async function more() {
    const id = ++seq.current;
    setLoading(true);
    const p = await query(rows.length);
    if (id !== seq.current) return;
    setRows((r) => [...r, ...p.rows]);
    setTotal(p.total);
    setLoading(false);
  }

  return (
    <>
      <div className="toolbar tb-grid">
        <h2>Reports</h2>
        <input
          type="search"
          className="search"
          placeholder="Search reports…"
          title={
            useCheque
              ? "Searches reference, cheque, template and file name"
              : "Searches reference, template and file name"
          }
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="stat">
          <b>{total.toLocaleString("en-IN")}</b> report
          {total === 1 ? "" : "s"}
          {anyFilter ? " (filtered)" : ""}
        </span>
        <span className="muted">From</span>
        <input
          className="rptdate"
          placeholder="dd/mm/yyyy"
          value={from}
          aria-invalid={badFrom}
          onChange={(e) => setFrom(e.target.value)}
        />
        <span className="muted">To</span>
        <input
          className="rptdate"
          placeholder="dd/mm/yyyy"
          value={to}
          aria-invalid={badTo}
          onChange={(e) => setTo(e.target.value)}
        />
        {anyFilter && (
          <button
            className="ghost small"
            onClick={() => {
              setQ("");
              setFrom("");
              setTo("");
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="rptwrap">
        {rows.length === 0 ? (
          <div className="rptempty">
            {loading
              ? "Loading…"
              : anyFilter
                ? "No reports match these filters"
                : "No reports yet. Generate one on the Entry screen."}
          </div>
        ) : (
          <table className="pv rpt">
            <colgroup>
              <col style={{ width: 130 }} />
              <col style={{ width: 160 }} />
              {useCheque && <col style={{ width: 130 }} />}
              <col style={{ width: 200 }} />
              <col style={{ width: 120 }} />
              <col style={{ width: 150 }} />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>Date</th>
                <th>Reference no</th>
                {useCheque && <th>Cheque no</th>}
                <th>Template</th>
                <th className="r">Transactions</th>
                <th className="r">Total (₹)</th>
                <th>File name</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <tr
                    className="rptrow"
                    onMouseDown={(e) => {
                      if (e.detail > 1) e.preventDefault(); // fast clicks must not select a word
                    }}
                    onClick={(e) => {
                      if (e.detail > 1) return; // only the first of fast clicks counts
                      const s = window.getSelection();
                      if (s && !s.isCollapsed) return; // the user is copying text, not opening
                      toggle(r.id);
                    }}
                    aria-expanded={openId === r.id}
                  >
                    <td>
                      <Icon name="down" className="ic-inline rptchev" />{" "}
                      {fmtDate(r.report_date)}
                    </td>
                    <td title={r.ref_no}>
                      {r.ref_no || <span className="faint">—</span>}
                    </td>
                    {useCheque && (
                      <td title={r.cheque_no}>
                        {r.cheque_no || <span className="faint">—</span>}
                      </td>
                    )}
                    <td title={r.template_name}>{r.template_name}</td>
                    <td className="r">{r.item_count}</td>
                    <td className="r">{formatPaise(r.total_paise)}</td>
                    <td className="dim" title={r.file_name}>
                      {r.file_name}
                    </td>
                  </tr>
                  {shownId === r.id && (
                    <tr className="rptdetail">
                      <td colSpan={useCheque ? 7 : 6}>
                        <div
                          className={`rptd ${closing ? "out" : "in"}`}
                          onAnimationEnd={(e) => {
                            if (e.target === e.currentTarget && closing)
                              setShownId(null);
                          }}
                        >
                          <div className="rptd-clip">
                            <div className="rptd-pad">
                              {items === null ? (
                                <span className="muted">Loading…</span>
                              ) : items.length === 0 ? (
                                <span className="muted">No transactions</span>
                              ) : (
                                <table className="rptitems">
                                  <colgroup>
                                    <col style={{ width: 48 }} />
                                    <col />
                                    <col style={{ width: 180 }} />
                                    <col style={{ width: 110 }} />
                                    <col style={{ width: 140 }} />
                                    <col style={{ width: 90 }} />
                                  </colgroup>
                                  <thead>
                                    <tr>
                                      <th className="n">No</th>
                                      <th>{labels.payee}</th>
                                      <th>{labels.account_no}</th>
                                      <th>{labels.entry_date}</th>
                                      <th className="r">
                                        {labels.amount_paise}
                                      </th>
                                      <th />
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {items.map((it, i) => (
                                      <tr key={it.uid}>
                                        <td className="n">{i + 1}</td>
                                        <td>{it.payee}</td>
                                        <td className="mono">
                                          {it.account_no}
                                        </td>
                                        <td>{fmtDate(it.entry_date)}</td>
                                        <td className="r">
                                          {formatPaise(it.amount_paise)}
                                        </td>
                                        <td>
                                          {it.deleted && (
                                            <span className="faint">
                                              deleted
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {rows.length < total && (
          <div className="rptmore">
            <button onClick={more} disabled={loading}>
              Show more ({(total - rows.length).toLocaleString("en-IN")} left)
            </button>
          </div>
        )}
      </div>
    </>
  );
}