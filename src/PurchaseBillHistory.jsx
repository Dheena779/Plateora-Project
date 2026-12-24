import RefreshButton from "./RefreshButton.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Image as ImageIcon,
  FileText,
  Search,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Package,
  ReceiptText,
  AlertTriangle,
  ZoomIn,
  ZoomOut,
  ScanLine,
  X,
} from "lucide-react";
import { Modal, Spinner, money } from "./ui.jsx";
import useLiveVersion from "./useLiveVersion.js";
import "./purchase-bill-history.css";

function imageURL(value) {
  if (!value) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin
      ? url.pathname + url.search
      : "";
  } catch {
    return "";
  }
}
function displayDate(value) {
  if (!value) return "Not reviewed";
  const date = new Date(
    value.length === 10 ? `${value}T12:00:00+05:30` : value,
  );
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      })
    : String(value);
}
function recordLabel(bill) {
  const type =
    bill.recordType ||
    bill.receivedRecordType ||
    bill.record?.kind ||
    bill.record?.type;
  if (bill.status !== "received") return "No business record yet";
  return type === "expense" || bill.expenseId || bill.mode === "expense"
    ? "Expense recorded"
    : "Purchase received";
}
function BillStatus({ bill }) {
  return (
    <span
      className={`pbh-status ${bill.status === "received" ? "received" : "review"}`}
    >
      {bill.status === "received" ? (
        <CheckCircle2 size={12} />
      ) : (
        <Clock3 size={12} />
      )}
      {bill.status === "received" ? "Received" : "Needs review"}
    </span>
  );
}

function BillImagePreview({ bill, api, outletId, onClose, onOpenDraft }) {
  const [record, setRecord] = useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [zoom, setZoom] = useState(1),
    [imageFailed, setImageFailed] = useState(false),
    [textOpen, setTextOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api(
      `/api/purchase-bills/${encodeURIComponent(bill.id)}?outletId=${encodeURIComponent(outletId)}`,
    )
      .then((value) => {
        if (!cancelled) setRecord(value);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bill.id, outletId, api]);
  const draft = record?.draft || bill,
    source = imageURL(draft.imageUrl || bill.imageUrl);
  return (
    <Modal
      title={draft.reference ? `Bill ${draft.reference}` : "Saved bill image"}
      wide
      onClose={onClose}
      footer={
        <>
          <span className="pbh-preview-footer-note">
            Original image · authenticated outlet access
          </span>
          <button className="button secondary" onClick={onClose}>
            Close
          </button>
          {onOpenDraft && (
            <button
              className="button primary"
              disabled={loading || !!error}
              onClick={() => {
                onClose();
                onOpenDraft(draft.id);
              }}
            >
              {draft.status === "received"
                ? "View saved record"
                : "Review this draft"}
              <ArrowUpRight size={16} />
            </button>
          )}
        </>
      }
    >
      <div className="pbh-preview-meta">
        <div>
          <strong>{draft.supplierName || "Supplier not reviewed"}</strong>
          <span>
            {displayDate(draft.date)} ·{" "}
            {draft.mode === "expense" ? "Expense only" : "Inventory purchase"}
          </span>
        </div>
        <div>
          <strong>{money(draft.totalPaise)}</strong>
          <BillStatus bill={draft} />
        </div>
      </div>
      {loading ? (
        <div className="pbh-preview-loading">
          <Spinner label="Opening original bill…" />
        </div>
      ) : error ? (
        <div className="pbh-error" role="alert">
          <AlertTriangle size={17} />
          {error}
        </div>
      ) : (
        <>
          <div className="pbh-preview-controls">
            <span>{draft.fileName || "Original attachment"}</span>
            <div>
              <button
                className="icon-button"
                aria-label="Zoom out saved bill"
                disabled={zoom <= 1}
                onClick={() => setZoom(Math.max(1, zoom - 0.25))}
              >
                <ZoomOut size={16} />
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                className="icon-button"
                aria-label="Zoom in saved bill"
                disabled={zoom >= 3}
                onClick={() => setZoom(Math.min(3, zoom + 0.25))}
              >
                <ZoomIn size={16} />
              </button>
            </div>
          </div>
          {source && !imageFailed ? (
            <div className="pbh-image-viewer">
              <img
                src={source}
                alt={`Original bill from ${draft.supplierName || "supplier"}${draft.reference ? `, reference ${draft.reference}` : ""}`}
                style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
                onError={() => setImageFailed(true)}
              />
            </div>
          ) : (
            <div className="pbh-image-missing">
              <ImageIcon size={33} />
              <h3>The original image is unavailable.</h3>
              <p>
                The saved review metadata remains available. Check your session
                and outlet access, then reopen the image.
              </p>
            </div>
          )}
          {draft.warnings?.length > 0 && (
            <div className="pbh-warning">
              <AlertTriangle size={15} />
              <span>{draft.warnings.join(" ")}</span>
            </div>
          )}
          {draft.rawText && (
            <>
              <button
                className="pbh-text-toggle"
                onClick={() => setTextOpen(!textOpen)}
                aria-expanded={textOpen}
              >
                <FileText size={15} />
                {textOpen ? "Hide" : "Show"} detected source text
              </button>
              {textOpen && (
                <pre className="pbh-source-text">{draft.rawText}</pre>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

export function PurchaseBillHistory({ data, api, onOpenDraft, refreshVersion }) {
  const liveVersion = useLiveVersion();
  const [bills, setBills] = useState([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [filter, setFilter] = useState("all"),
    [search, setSearch] = useState(""),
    [preview, setPreview] = useState(null),
    [failedImages, setFailedImages] = useState(new Set());
  const sequence = useRef(0),
    outletId = data.outlet.id;
  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const response = await api(
        `/api/purchase-bills?outletId=${encodeURIComponent(outletId)}`,
      );
      if (current === sequence.current) {
        const list = Array.isArray(response.bills)
          ? response.bills
          : response.drafts || [];
        setBills(
          [...list].sort(
            (a, b) =>
              new Date(b.createdAt || b.date || 0) -
              new Date(a.createdAt || a.date || 0),
          ),
        );
      }
    } catch (err) {
      if (current === sequence.current) setError(err.message);
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [api, outletId]);
  useEffect(() => {
    load();
    return () => {
      sequence.current++;
    };
  }, [load, liveVersion, refreshVersion]);
  const closePreview = useCallback(() => setPreview(null), []);
  const visible = bills.filter(
    (bill) =>
      (filter === "all" ||
        (filter === "drafts" && bill.status !== "received") ||
        (filter === "purchases" && bill.mode !== "expense") ||
        (filter === "expenses" && bill.mode === "expense")) &&
      `${bill.supplierName || ""} ${bill.reference || ""} ${bill.fileName || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const received = bills.filter((bill) => bill.status === "received").length;
  return (
    <section className="pbh-page">
      <header className="pbh-heading">
        <div>
          <span className="pbh-heading-label">
            <ImageIcon size={15} />
            Purchase document library
          </span>
          <h2>Bill images & review history</h2>
          <p>
            Original bills, saved review drafts and their linked purchase or
            expense records.
          </p>
        </div>
        <RefreshButton label="Refresh history" onClick={load} disabled={loading} loading={loading} />
      </header>
      <div className="pbh-summary">
        <div>
          <ImageIcon size={19} />
          <span>
            <strong>{bills.length}</strong>
            <small>Saved bill images</small>
          </span>
        </div>
        <div>
          <Clock3 size={19} />
          <span>
            <strong>{bills.length - received}</strong>
            <small>Awaiting review</small>
          </span>
        </div>
        <div>
          <CheckCircle2 size={19} />
          <span>
            <strong>{received}</strong>
            <small>Business records saved</small>
          </span>
        </div>
      </div>
      <div className="pbh-toolbar">
        <div className="pbh-tabs" role="group" aria-label="Filter saved bills">
          {[
            ["all", "All bills"],
            ["drafts", "Needs review"],
            ["purchases", "Inventory"],
            ["expenses", "Expenses"],
          ].map(([id, label]) => (
            <button
              key={id}
              className={filter === id ? "active" : ""}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="pbh-search search-control">
          <Search size={16} />
          <input
            aria-label="Search saved bills"
            placeholder="Supplier, bill number or filename"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      {error && (
        <div className="pbh-error" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button className="button ghost" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {loading && !bills.length ? (
        <div className="pbh-loading">
          <Spinner label="Loading saved bill images…" />
        </div>
      ) : (
        <div className="pbh-table-wrap">
          <table className="pbh-table">
            <thead>
              <tr>
                <th>Original bill</th>
                <th>Supplier / reference</th>
                <th>Bill date</th>
                <th>Record type</th>
                <th className="numeric">Bill total</th>
                <th>Status / linked record</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((bill) => {
                const image = imageURL(bill.imageUrl),
                  recordId =
                    bill.recordId ||
                    bill.receivedRecordId ||
                    bill.purchaseOrderId ||
                    bill.expenseId ||
                    bill.record?.id;
                return (
                  <tr key={bill.id}>
                    <td>
                      <button
                        className="pbh-thumbnail"
                        onClick={() => setPreview(bill)}
                        aria-label={`View original bill ${bill.reference || bill.fileName || bill.id}`}
                      >
                        {image && !failedImages.has(bill.id) ? (
                          <img
                            src={image}
                            alt=""
                            loading="lazy"
                            onError={() =>
                              setFailedImages(
                                (current) => new Set([...current, bill.id]),
                              )
                            }
                          />
                        ) : (
                          <ImageIcon size={23} />
                        )}
                        <span>
                          <ImageIcon size={10} />
                          View
                        </span>
                      </button>
                    </td>
                    <td>
                      <div className="pbh-bill-name">
                        <strong>
                          {bill.supplierName || "Supplier not reviewed"}
                        </strong>
                        <span>
                          {bill.reference || "Bill number not reviewed"}
                        </span>
                        <small>{bill.fileName || "Uploaded bill image"}</small>
                      </div>
                    </td>
                    <td>{displayDate(bill.date)}</td>
                    <td>
                      <span
                        className={`pbh-mode ${bill.mode === "expense" ? "expense" : ""}`}
                      >
                        {bill.mode === "expense" ? (
                          <ReceiptText size={13} />
                        ) : (
                          <Package size={13} />
                        )}
                        {bill.mode === "expense" ? "Expense only" : "Inventory"}
                      </span>
                    </td>
                    <td className="numeric">
                      <strong className="pbh-bill-total">
                        {money(bill.totalPaise)}
                      </strong>
                      {bill.totalSource === "calculated" &&
                        bill.status !== "received" && (
                          <small className="pbh-calculated">
                            Calculated · review required
                          </small>
                        )}
                    </td>
                    <td>
                      <div className="pbh-record-status">
                        <BillStatus bill={bill} />
                        <span>
                          {recordLabel(bill)}
                          {recordId ? ` · ${String(recordId).slice(-10)}` : ""}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="pbh-row-actions">
                        <button
                          className="icon-button"
                          aria-label={`View image for ${bill.reference || bill.id}`}
                          onClick={() => setPreview(bill)}
                        >
                          <ImageIcon size={17} />
                        </button>
                        <button
                          className="button secondary"
                          onClick={() => onOpenDraft?.(bill.id)}
                        >
                          {bill.status === "received"
                            ? "View record"
                            : "Review draft"}
                          <ArrowUpRight size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!visible.length && (
            <div className="pbh-empty">
              <ImageIcon size={37} strokeWidth={1.3} />
              <h3>
                {bills.length
                  ? "No matching bills"
                  : "Keep the source with the record."}
              </h3>
              <p>
                {bills.length
                  ? "Try another supplier, reference or filter."
                  : "Import a bill image to create a review draft. The original attachment remains available here after receipt."}
              </p>
            </div>
          )}
        </div>
      )}
      {preview && (
        <BillImagePreview
          bill={preview}
          api={api}
          outletId={outletId}
          onClose={closePreview}
          onOpenDraft={onOpenDraft}
        />
      )}
    </section>
  );
}

export default PurchaseBillHistory;
