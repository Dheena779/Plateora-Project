import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  X,
  UploadCloud,
  ScanLine,
  Image as ImageIcon,
  FileText,
  Plus,
  Trash2,
  Check,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  Package,
  ReceiptText,
  ChevronDown,
} from "lucide-react";
import { Spinner, money, requestId } from "./ui.jsx";
import "./purchase-bill-import.css";

const MAX_IMAGE = 8 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
const units = ["kg", "g", "gm", "L", "ml", "piece", "pcs", "pack"];
const billUnitLabel = (value) => String(value || "").trim();
const unitChoices = (line) => [...new Set([...units, line.detectedUnit, line.unit].filter(Boolean))];
const localDate = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const rupees = (value) => Math.round(Number(value || 0) * 100);
const toMilli = (value) => Math.round(Number(value || 0) * 1000);
const numberText = (value) =>
  Number.isFinite(Number(value)) ? String(Number(value)) : "";
const normalizedUnit = (value) =>
  ({
    kgs: "kg",
    kilogram: "kg",
    kilograms: "kg",
    gm: "g",
    gms: "g",
    gram: "g",
    grams: "g",
    l: "litre",
    lt: "litre",
    ltr: "litre",
    ltrs: "litre",
    liter: "litre",
    liters: "litre",
    litres: "litre",
    milliliter: "ml",
    milliliters: "ml",
    millilitre: "ml",
    millilitres: "ml",
    nos: "piece",
    pcs: "piece",
    pc: "piece",
    no: "piece",
    pieces: "piece",
    unit: "piece",
    units: "piece",
    packs: "pack",
    packet: "pack",
    packets: "pack",
    pkt: "pack",
    pkts: "pack",
  })[
    String(value || "")
      .trim()
      .toLowerCase()
  ] ||
  String(value || "")
    .trim()
    .toLowerCase();
function safeBillImage(value) {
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
function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () =>
      reject(
        new Error(
          "The selected image could not be read. Please choose the file again.",
        ),
      );
    reader.readAsDataURL(file);
  });
}
function confidenceLabel(value) {
  if (value === "review") return "Review";
  if (value === "high") return "Detected";
  if (value == null || !Number.isFinite(Number(value))) return null;
  const percent = Number(value) <= 1 ? Number(value) * 100 : Number(value);
  return `${Math.round(Math.max(0, Math.min(100, percent)))}% confidence`;
}
function fromDraft(item, materials, index) {
  const matched = item.materialId
    ? materials.find(
        (material) => String(material.id) === String(item.materialId),
      )
    : null;
  const detectedUnit = billUnitLabel(item.unitLabel || item.unit),
    mappedUnit = matched && normalizedUnit(matched.unit) !== normalizedUnit(detectedUnit)
      ? billUnitLabel(matched.unit) : detectedUnit;
  const quantity = item.quantity == null ? "" : numberText(item.quantity);
  const unitPrice =
    item.unitPricePaise != null
      ? item.unitPricePaise
      : Number(item.quantity) > 0 && item.lineTotalPaise != null
        ? Math.round(item.lineTotalPaise / Number(item.quantity))
        : null;
  return {
    key: requestId(),
    sourceIndex: index + 1,
    description: item.description || "",
    name: matched?.name || item.description || "",
    materialId: matched?.id || "",
    unit: mappedUnit,
    detectedUnit,
    quantity,
    unitCost: unitPrice == null ? "" : (Number(unitPrice) / 100).toFixed(2),
    lineTotal:
      item.lineTotalPaise != null
        ? (Number(item.lineTotalPaise) / 100).toFixed(2)
        : unitPrice != null && Number(item.quantity) > 0
          ? (
              Math.round(Number(item.quantity) * Number(unitPrice)) / 100
            ).toFixed(2)
          : "",
    taxPercent: item.taxBps == null ? "0" : numberText(item.taxBps / 100),
    confidence: item.confidence,
    unitConfirmed: Boolean(detectedUnit) && normalizedUnit(detectedUnit) === normalizedUnit(mappedUnit),
    detectedTotalPaise: item.lineTotalPaise ?? null,
  };
}

export function PurchaseBillImport({
  data,
  api,
  onClose,
  onSaved,
  initialDraftId = null,
}) {
  const [file, setFile] = useState(null),
    [preview, setPreview] = useState(""),
    [dragging, setDragging] = useState(false),
    [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState(null),
    [materials, setMaterials] = useState([]),
    [suppliers, setSuppliers] = useState([]),
    [lines, setLines] = useState([]);
  const [mode, setMode] = useState("inventory"),
    [supplierId, setSupplierId] = useState(""),
    [supplierName, setSupplierName] = useState(""),
    [reference, setReference] = useState(""),
    [date, setDate] = useState(localDate());
  const [tax, setTax] = useState("0.00"),
    [roundOff, setRoundOff] = useState("0.00"),
    [printedTotal, setPrintedTotal] = useState("0.00"),
    [paid, setPaid] = useState("0.00"),
    [expenseCategory, setExpenseCategory] = useState("Supplies");
  const [reconciliationReason, setReconciliationReason] = useState("");
  const [reviewed, setReviewed] = useState(false),
    [rawTextOpen, setRawTextOpen] = useState(false),
    [scanBusy, setScanBusy] = useState(false),
    [receiveBusy, setReceiveBusy] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState(null);
  const panelRef = useRef(null),
    inputRef = useRef(null),
    scanId = useRef(requestId()),
    receiveId = useRef(requestId()),
    receiveAttempt = useRef(null),
    urls = useRef(new Set());
  const titleId = useId(),
    busy = scanBusy || receiveBusy,
    locked = busy || pending,
    outletId = data.outlet.id;
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    const previous = document.activeElement;
    const controls = () => [
      ...(panelRef.current?.querySelectorAll(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      ) || []),
    ];
    controls()[0]?.focus();
    const handle = (event) => {
      if (event.key === "Escape") close();
      if (event.key === "Tab") {
        const nodes = controls();
        if (!nodes.length) {
          event.preventDefault();
          return;
        }
        if (event.shiftKey && document.activeElement === nodes[0]) {
          event.preventDefault();
          nodes.at(-1).focus();
        } else if (!event.shiftKey && document.activeElement === nodes.at(-1)) {
          event.preventDefault();
          nodes[0].focus();
        }
      }
    };
    document.addEventListener("keydown", handle);
    return () => {
      document.removeEventListener("keydown", handle);
      if (previous?.isConnected) previous.focus();
    };
  }, [close]);
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  function hydrate(response, stored = false) {
    const value = response.draft,
      availableMaterials = response.materials || [],
      availableSuppliers = response.suppliers || [];
    if (!value?.id)
      throw new Error(
        "The bill service returned no review draft. No stock was changed.",
      );
    setDraft(value);
    setMaterials(availableMaterials);
    setSuppliers(availableSuppliers);
    setLines(
      (value.items || []).map((item, index) =>
        fromDraft(item, availableMaterials, index),
      ),
    );
    setMode(value.mode === "expense" ? "expense" : "inventory");
    setSupplierName(value.supplierName || "");
    setSupplierId(value.supplierId || "");
    setReference(value.reference || "");
    setDate(value.date || "");
    setTax((Number(value.taxPaise || 0) / 100).toFixed(2));
    setRoundOff((Number(value.roundOffPaise || 0) / 100).toFixed(2));
    setPrintedTotal((Number(value.totalPaise || 0) / 100).toFixed(2));
    setPaid("0.00");
    setReconciliationReason(value.reconciliationReason || "");
    setReviewed(false);
    setExpenseCategory(
      value.expenseCategory ||
        (value.mode === "expense" ? "Meals & refreshments" : "Supplies"),
    );
    setRawTextOpen(!(value.items || []).length);
    receiveAttempt.current = null;
    receiveId.current = requestId();
    setResult(value.status === "received" ? response : null);
    if (stored) {
      setFile(null);
      setPreview(safeBillImage(value.imageUrl));
      setZoom(1);
    }
    if (!(value.items || []).length && value.status !== "received")
      setError(
        "No reliable item rows were detected. Review the source text and enter the bill lines manually before continuing.",
      );
  }
  useEffect(() => {
    if (!initialDraftId) return;
    let cancelled = false;
    setScanBusy(true);
    setError("");
    setDraft(null);
    setResult(null);
    api(
      `/api/purchase-bills/${encodeURIComponent(initialDraftId)}?outletId=${encodeURIComponent(outletId)}`,
    )
      .then((response) => {
        if (!cancelled) hydrate(response, true);
      })
      .catch((err) => {
        if (!cancelled)
          setError(`The saved bill could not be opened. ${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setScanBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialDraftId, outletId, api]);

  const subtotal = lines.reduce((sum, line) => sum + rupees(line.lineTotal), 0);
  const lineTax = lines.reduce((sum, line) => {
    const base = rupees(line.lineTotal);
    return sum + Math.round((base * Number(line.taxPercent || 0)) / 100);
  }, 0);
  const totalTax = rupees(tax),
    roundOffPaise = rupees(roundOff),
    reviewedTotal = rupees(printedTotal),
    expectedTotal = subtotal + totalTax + roundOffPaise,
    variance = reviewedTotal - expectedTotal;
  const mapped = lines.filter((line) => line.materialId).length,
    newMaterials = lines.length - mapped;
  const invalidLines = lines.some(
    (line) =>
      !line.description.trim() ||
      !Number.isFinite(Number(line.quantity)) ||
      Number(line.quantity) <= 0 ||
      line.unitCost === "" ||
      line.lineTotal === "" ||
      !Number.isFinite(Number(line.unitCost)) ||
      Number(line.unitCost) < 0 ||
      !Number.isFinite(Number(line.lineTotal)) ||
      Number(line.lineTotal) < 0 ||
      !Number.isFinite(Number(line.taxPercent)) ||
      Number(line.taxPercent) < 0 ||
      Number(line.taxPercent) > 100 ||
      (mode === "inventory" &&
        (!line.unit.trim() ||
          (!line.materialId && !line.name.trim()) ||
          !line.unitConfirmed)),
  );

  function changeReview() {
    setReviewed(false);
    setError("");
    if (!pending) {
      receiveAttempt.current = null;
      receiveId.current = requestId();
    }
  }
  async function chooseFile(value) {
    if (!value || locked) return;
    setError("");
    const mime =
      value.type ||
      (/\.webp$/i.test(value.name)
        ? "image/webp"
        : /\.png$/i.test(value.name)
          ? "image/png"
          : /\.jpe?g$/i.test(value.name)
            ? "image/jpeg"
            : "");
    if (!ACCEPTED.includes(mime)) {
      setError(
        "Choose a JPG, PNG or WEBP image. PDFs and other file types are not supported in this import.",
      );
      return;
    }
    if (value.size > MAX_IMAGE) {
      setError(
        "This image is larger than 8 MB. Export a smaller image and try again.",
      );
      return;
    }
    if (!value.size) {
      setError(
        "The selected file is empty. Please choose a readable bill image.",
      );
      return;
    }
    const url = URL.createObjectURL(value);
    urls.current.add(url);
    if (preview.startsWith("blob:")) {
      URL.revokeObjectURL(preview);
      urls.current.delete(preview);
    }
    setFile({ blob: value, mime, name: value.name });
    setPreview(url);
    setZoom(1);
    setDraft(null);
    setLines([]);
    setResult(null);
    setReviewed(false);
    setPending(false);
    receiveAttempt.current = null;
    scanId.current = requestId();
    receiveId.current = requestId();
  }
  async function scan() {
    if (!file || busy) return;
    setScanBusy(true);
    setError("");
    try {
      const response = await api("/api/purchase-bills/scan", {
        method: "POST",
        body: {
          outletId,
          commandId: scanId.current,
          imageBase64: await readImage(file.blob),
          mimeType: file.mime,
          fileName: file.name,
        },
      });
      hydrate(response);
    } catch (err) {
      setError(
        `${err.message} No inventory or expense record has been created.`,
      );
    } finally {
      setScanBusy(false);
    }
  }
  function editLine(key, patch) {
    if (locked) return;
    setLines((previous) =>
      previous.map((line) => {
        if (line.key !== key) return line;
        const updated = { ...line, ...patch };
        if (
          "quantity" in patch &&
          Number(updated.quantity) > 0 &&
          (!line.quantity ||
            Number(line.quantity) <= 0 ||
            updated.unitCost === "") &&
          line.lineTotal !== ""
        )
          updated.unitCost = (
            Math.round(rupees(line.lineTotal) / Number(updated.quantity)) / 100
          ).toFixed(2);
        else if ("quantity" in patch || "unitCost" in patch)
          updated.lineTotal = (
            Math.round(
              (toMilli(updated.quantity) * rupees(updated.unitCost)) / 1000,
            ) / 100
          ).toFixed(2);
        if ("lineTotal" in patch && Number(updated.quantity) > 0)
          updated.unitCost = (
            Math.round(rupees(updated.lineTotal) / Number(updated.quantity)) /
            100
          ).toFixed(2);
        return updated;
      }),
    );
    changeReview();
  }
  async function reread() {
    if (!draft?.id || busy || result) return;
    setScanBusy(true);
    setError("");
    try {
      hydrate(await api(`/api/purchase-bills/${draft.id}/reread`, {
        method: "POST", body: { outletId, commandId: requestId() },
      }));
    } catch (err) {
      setError(`${err.message} Your review fields have been kept.`);
    } finally { setScanBusy(false); }
  }
  function mapLine(line, id) {
    const material = materials.find((row) => String(row.id) === String(id));
    editLine(
      line.key,
      material
        ? {
            materialId: material.id,
            name: material.name,
            unit: normalizedUnit(line.detectedUnit) === normalizedUnit(material.unit)
              ? line.detectedUnit : material.unit,
            unitConfirmed:
              normalizedUnit(line.detectedUnit) ===
              normalizedUnit(material.unit),
          }
        : {
            materialId: "",
            name: line.description,
            unit: line.detectedUnit || "",
            unitConfirmed: Boolean(line.detectedUnit),
          },
    );
  }
  function addLine() {
    setLines((previous) => [
      ...previous,
      {
        key: requestId(),
        sourceIndex: null,
        description: "",
        name: "",
        materialId: "",
        unit: "piece",
        detectedUnit: "piece",
        quantity: "1",
        unitCost: "0.00",
        lineTotal: "0.00",
        taxPercent: "0",
        confidence: null,
        unitConfirmed: true,
        detectedTotalPaise: null,
      },
    ]);
    changeReview();
  }
  function validate() {
    if (!draft?.id) throw new Error("Read a bill image before receiving it.");
    if (!supplierId && !supplierName.trim())
      throw new Error(
        mode === "expense"
          ? "Enter the payee shown on the bill."
          : "Select a supplier or enter the supplier name.",
      );
    if (!date) throw new Error("Review and select the bill date.");
    if (!reference.trim()) throw new Error("Enter a bill or reference number.");
    if (!lines.length || invalidLines)
      throw new Error(
        "Review each line: descriptions, quantities, units, mappings and prices must be valid. Confirm any unit conversion.",
      );
    if (
      !Number.isFinite(reviewedTotal) ||
      reviewedTotal <= 0 ||
      !Number.isFinite(totalTax) ||
      totalTax < 0
    )
      throw new Error(
        "Enter a positive reviewed bill total and a nonnegative tax amount.",
      );
    if (!Number.isFinite(roundOffPaise) || Math.abs(roundOffPaise) > 1000)
      throw new Error("Round-off must be a valid amount between −₹10 and ₹10.");
    if ((variance !== 0 || roundOffPaise !== 0) && !reconciliationReason.trim())
      throw new Error(
        "Explain any round-off or difference between the printed total and the reviewed record total.",
      );
    if (expectedTotal <= 0)
      throw new Error("The derived record total must be positive.");
    if (
      !Number.isFinite(Number(paid)) ||
      Number(paid) < 0 ||
      rupees(paid) > expectedTotal
    )
      throw new Error(
        "Amount paid must be between zero and the derived record total.",
      );
    if (!reviewed)
      throw new Error(
        "Confirm that you reviewed the source bill and its detected values.",
      );
  }
  async function receive() {
    if (busy) return;
    try {
      if (!pending) validate();
    } catch (err) {
      setError(err.message);
      return;
    }
    setReceiveBusy(true);
    setError("");
    if (!receiveAttempt.current)
      receiveAttempt.current = {
        reviewed: true,
        outletId,
        commandId: receiveId.current,
        mode,
        expenseCategory,
        ...(supplierId ? { supplierId } : {}),
        supplierName: supplierName.trim(),
        reference: reference.trim(),
        date,
        paidPaise: rupees(paid),
        printedTotalPaise: reviewedTotal,
        taxPaise: totalTax,
        roundOffPaise,
        reconciliationReason: reconciliationReason.trim(),
        items: lines.map((line) => ({
          description: line.description.trim(),
          ...(line.materialId
            ? { materialId: line.materialId }
            : { name: (line.name || line.description).trim() }),
          unit: normalizedUnit(line.unit),
          unitLabel: line.unit.trim(),
          quantityMilli: toMilli(line.quantity),
          unitCostPaise: rupees(line.unitCost),
          lineTotalPaise: rupees(line.lineTotal),
          taxBps: Math.round(Number(line.taxPercent || 0) * 100),
        })),
      };
    try {
      const response = await api(
        `/api/purchase-bills/${encodeURIComponent(draft.id)}/receive`,
        { method: "POST", body: receiveAttempt.current },
      );
      setResult(response);
      setPending(false);
      await onSaved?.(response);
    } catch (err) {
      const uncertain = !err.status || err.status >= 500;
      setPending(uncertain);
      if (!uncertain) {
        receiveAttempt.current = null;
        receiveId.current = requestId();
      }
      setError(
        uncertain
          ? `${err.message} Receipt confirmation is unknown. Retry the same request to check the result without receiving it twice.`
          : err.message,
      );
    } finally {
      setReceiveBusy(false);
    }
  }

  return (
    <div
      className="pbi-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <section
        ref={panelRef}
        className="pbi-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="pbi-header">
          <div className="pbi-heading-icon">
            <ScanLine size={24} />
          </div>
          <div>
            <h2 id={titleId}>Import purchase bill</h2>
            <p>{data.outlet.name} · Image-to-record review</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close bill import"
            onClick={close}
            disabled={busy}
          >
            <X size={21} />
          </button>
        </header>
        <div className="pbi-progress" aria-label="Import progress">
          {[
            ["Upload bill", !!file],
            ["Review detected items", !!draft],
            ["Confirm receipt", !!result],
          ].map(([label, reached], index) => (
            <React.Fragment key={label}>
              {index > 0 && <span className="pbi-step-line" />}
              <span className={`pbi-step ${reached ? "complete" : ""}`}>
                <b>{reached ? <Check size={12} /> : index + 1}</b>
                {label}
              </span>
            </React.Fragment>
          ))}
        </div>
        {result ? (
          <div className="pbi-success" role="region" aria-label="Receipt confirmation" tabIndex={0}>
            <CheckCircle2 size={53} strokeWidth={1.4} />
            <h3>
              {mode === "expense" ? "Expense recorded." : "Purchase received."}
            </h3>
            <p>
              {mode === "expense"
                ? "The reviewed bill was saved to expenses. No inventory was changed."
                : "The reviewed items were received into inventory and the purchase record was saved."}
            </p>
            <strong>
              {money(
                result.purchaseOrder?.totalPaise ??
                  result.record?.totalPaise ??
                  expectedTotal,
              )}
            </strong>
            <span>
              {reference} · {supplierName}
            </span>
              <ul className="pbi-received-items" aria-label="Received bill items">
                {lines.map((line) => <li key={line.key}>
                  <strong>{line.description}</strong>
                  <span>{line.quantity} {line.unit}</span>
                  <span>{money(rupees(line.lineTotal))}</span>
                </li>)}
              </ul>
          </div>
        ) : (
          <div className="pbi-content">
            <aside className="pbi-source">
              <div className="pbi-source-heading">
                <span>
                  <ImageIcon size={16} />
                  Source bill
                </span>
                {(file || draft) && (
                  <button
                    className="button ghost"
                    disabled={locked}
                    onClick={() => inputRef.current?.click()}
                  >
                    Change image
                  </button>
                )}
              </div>
              <input
                ref={inputRef}
                className="pbi-file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                aria-label="Choose a bill image"
                disabled={locked}
                onChange={(event) => chooseFile(event.target.files?.[0])}
              />
              {!preview ? (
                <div
                  className={`pbi-dropzone ${dragging ? "dragging" : ""}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (!locked) setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    chooseFile(event.dataTransfer.files?.[0]);
                  }}
                >
                  <div>
                    <UploadCloud size={37} strokeWidth={1.3} />
                  </div>
                  <h3>Bring your bill into Plateora.</h3>
                  <p>
                    Drop a grocery or expense bill here,
                    <br />
                    or select an image from your device.
                  </p>
                  <button
                    className="button secondary"
                    disabled={locked}
                    onClick={() => inputRef.current?.click()}
                  >
                    Choose bill image
                  </button>
                  <small>JPG, PNG or WEBP · up to 8 MB</small>
                </div>
              ) : (
                <>
                  <div className="pbi-image-tools">
                    <span title={file?.name || draft?.fileName}>
                      {file?.name || draft?.fileName || "Saved bill image"}
                    </span>
                    <div>
                      <button
                        className="icon-button"
                        aria-label="Zoom out bill image"
                        disabled={zoom <= 1}
                        onClick={() => setZoom(Math.max(1, zoom - 0.25))}
                      >
                        <ZoomOut size={16} />
                      </button>
                      <span>{Math.round(zoom * 100)}%</span>
                      <button
                        className="icon-button"
                        aria-label="Zoom in bill image"
                        disabled={zoom >= 3}
                        onClick={() => setZoom(Math.min(3, zoom + 0.25))}
                      >
                        <ZoomIn size={16} />
                      </button>
                    </div>
                  </div>
                  <div className="pbi-image-frame">
                    <img
                      src={preview}
                      alt={`Source bill: ${file?.name || draft?.fileName || reference || "saved image"}`}
                      style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
                    />
                  </div>
                  <div className="pbi-source-note">
                    <FileText size={14} />
                    <span>
                      The source image stays attached to the review draft.
                      Detected text never changes stock until you confirm
                      receipt.
                    </span>
                  </div>
                </>
              )}
              {file && !draft && (
                <button
                  className="button primary pbi-scan-button"
                  disabled={busy}
                  onClick={scan}
                >
                  {scanBusy ? (
                    <Spinner label="Reading bill image…" />
                  ) : (
                    <>
                      <ScanLine size={18} />
                      Read bill image
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
              )}
                {draft && (
                <button
                  className="button ghost pbi-rescan"
                    disabled={locked}
                    onClick={reread}
                    title="Read the original again and replace the current review fields. Inventory stays unchanged."
                >
                  <RefreshCw size={14} />
                  Read image again
                </button>
              )}
            </aside>
            <main className="pbi-review">
              {error && (
                <div className="pbi-error" role="alert">
                  <AlertTriangle size={18} />
                  <span>{error}</span>
                </div>
              )}
              {!draft ? (
                <div className="pbi-before-review">
                  <div className="pbi-before-icon">
                    <ReceiptText size={40} strokeWidth={1.2} />
                  </div>
                  <h3>A review, not a blind import.</h3>
                  <p>
                    Plateora reads the bill into a draft. You check item
                    quantities, units and prices, then decide whether to receive
                    inventory or record an expense.
                  </p>
                  <div>
                    <span>
                      <CheckCircle2 size={15} />
                      Original image for comparison
                    </span>
                    <span>
                      <CheckCircle2 size={15} />
                      Editable rows and material mapping
                    </span>
                    <span>
                      <CheckCircle2 size={15} />
                      Stock updated only after confirmation
                    </span>
                  </div>
                  {scanBusy && (
                    <div className="pbi-ocr-running">
                      <Spinner
                        label={
                          initialDraftId
                            ? "Opening saved bill…"
                            : "Recognizing text and preparing review rows…"
                        }
                      />
                      <small>Large images can take a little longer.</small>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <section className="pbi-review-heading">
                    <div>
                      <h3>Review detected bill</h3>
                      <p>
                        {lines.length} item{" "}
                        {lines.length === 1 ? "row" : "rows"} · Compare every
                        value with the original image.
                      </p>
                    </div>
                    <span className="pbi-draft-badge">Review required</span>
                  </section>
                  {draft.totalSource === "calculated" && (
                    <div className="pbi-warnings">
                      <AlertTriangle size={16} />
                      <p>
                        The bill total was calculated from detected line
                        amounts. Confirm or correct it against the printed bill
                        before receiving.
                      </p>
                    </div>
                  )}
                  {draft.warnings?.length > 0 && (
                    <div className="pbi-warnings">
                      <AlertTriangle size={16} />
                      <div>
                        {draft.warnings.map((warning, index) => (
                          <p key={index}>{warning}</p>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="pbi-mode-selector">
                    <label className="field">
                      Record this bill as
                      <select
                        value={mode}
                        disabled={locked}
                        onChange={(event) => {
                          setMode(event.target.value);
                          if (event.target.value === "expense")
                            setSupplierId("");
                          changeReview();
                        }}
                      >
                        <option value="inventory">Inventory purchase</option>
                        <option value="expense">Expense only</option>
                      </select>
                    </label>
                    <div>
                      <span
                        className={mode === "expense" ? "pbi-mode-expense" : ""}
                      >
                        {mode === "inventory" ? (
                          <Package size={18} />
                        ) : (
                          <ReceiptText size={18} />
                        )}
                      </span>
                      <p>
                        {mode === "inventory"
                          ? "Receive reviewed raw materials into stock. New material names are created only on confirmation."
                          : "Record a meal, service or other expense. This mode does not create materials or change stock."}
                      </p>
                    </div>
                  </div>
                  <div className="pbi-bill-fields">
                    {mode === "inventory" && (
                      <label className="field">
                        Supplier
                        <select
                          value={supplierId || "__new__"}
                          disabled={locked}
                          onChange={(event) => {
                            const id =
                              event.target.value === "__new__"
                                ? ""
                                : event.target.value;
                            setSupplierId(id);
                            if (id)
                              setSupplierName(
                                suppliers.find(
                                  (supplier) => String(supplier.id) === id,
                                )?.name || "",
                              );
                            changeReview();
                          }}
                        >
                          <option value="__new__">
                            Create / use bill supplier name
                          </option>
                          {suppliers.map((supplier) => (
                            <option key={supplier.id} value={supplier.id}>
                              {supplier.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="field">
                      {mode === "expense"
                        ? "Payee / business name"
                        : "Supplier name"}
                      <input
                        value={supplierName}
                        maxLength={150}
                        disabled={locked || !!supplierId}
                        onChange={(event) => {
                          setSupplierName(event.target.value);
                          changeReview();
                        }}
                      />
                    </label>
                    <label className="field">
                      Bill / reference number
                      <input
                        value={reference}
                        maxLength={100}
                        disabled={locked}
                        onChange={(event) => {
                          setReference(event.target.value);
                          changeReview();
                        }}
                      />
                    </label>
                    <label className="field">
                      Bill date
                      <input
                        type="date"
                        value={date}
                        disabled={locked}
                        onChange={(event) => {
                          setDate(event.target.value);
                          changeReview();
                        }}
                      />
                    </label>
                    {mode === "expense" && (
                      <label className="field">
                        Expense category
                        <select
                          value={expenseCategory}
                          disabled={locked}
                          onChange={(event) => {
                            setExpenseCategory(event.target.value);
                            changeReview();
                          }}
                        >
                          {[
                            "Meals & refreshments",
                            "Supplies",
                            "Utilities",
                            "Maintenance",
                            "Transport",
                            "Other",
                          ].map((value) => (
                            <option key={value}>{value}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="pbi-lines-heading">
                    <h4>
                      Bill items <span>{lines.length}</span>
                    </h4>
                    <button
                      className="button ghost"
                      disabled={locked}
                      onClick={addLine}
                    >
                      <Plus size={15} />
                      Add missing row
                    </button>
                  </div>
                  <div className="pbi-lines">
                    {lines.map((line, index) => (
                      <article
                        className={`pbi-line ${!line.unitConfirmed && mode === "inventory" ? "needs-unit-review" : ""}`}
                        key={line.key}
                      >
                        <header>
                          <span className="pbi-line-index">{index + 1}</span>
                          <input
                            aria-label={`Item ${index + 1} description`}
                            value={line.description}
                            placeholder="Detected item description"
                            disabled={locked}
                            maxLength={200}
                            onChange={(event) =>
                              editLine(line.key, {
                                description: event.target.value,
                                ...(!line.materialId &&
                                (!line.name || line.name === line.description)
                                  ? { name: event.target.value }
                                  : {}),
                              })
                            }
                          />
                          <span
                            className={`pbi-confidence ${line.confidence === "review" || Number(line.confidence) <= 0.7 ? "low" : ""}`}
                          >
                            {confidenceLabel(line.confidence)}
                          </span>
                          <button
                            className="icon-button"
                            aria-label={`Remove item ${index + 1}`}
                            disabled={locked}
                            onClick={() => {
                              setLines(
                                lines.filter((row) => row.key !== line.key),
                              );
                              changeReview();
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </header>
                        {mode === "inventory" && (
                          <div className="pbi-mapping">
                            <label className="field">
                              Inventory material
                              <select
                                value={line.materialId || "__new__"}
                                disabled={locked}
                                onChange={(event) =>
                                  mapLine(
                                    line,
                                    event.target.value === "__new__"
                                      ? ""
                                      : event.target.value,
                                  )
                                }
                              >
                                <option value="__new__">
                                  + Create a new material
                                </option>
                                {materials.map((material) => (
                                  <option key={material.id} value={material.id}>
                                    {material.name} ({material.unit})
                                  </option>
                                ))}
                              </select>
                            </label>
                            {!line.materialId && (
                              <label className="field">
                                New material name
                                <input
                                  value={line.name}
                                  maxLength={120}
                                  disabled={locked}
                                  onChange={(event) =>
                                    editLine(line.key, {
                                      name: event.target.value,
                                    })
                                  }
                                />
                              </label>
                            )}
                          </div>
                        )}
                        <div className="pbi-line-values">
                          <label className="field">
                            Quantity
                            <input
                              type="number"
                              min=".001"
                              step=".001"
                              value={line.quantity}
                              disabled={locked}
                              onChange={(event) =>
                                editLine(line.key, {
                                  quantity: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label className="field">
                            Unit
                              <select
                                value={line.unit}
                                aria-label={line.materialId && mode === "inventory" ? `Item ${index + 1} stock unit` : "Unit"}
                                disabled={locked}
                                onChange={(event) =>
                                  editLine(line.key, {
                                    unit: event.target.value,
                                    unitConfirmed: Boolean(event.target.value) && (
                                      normalizedUnit(line.detectedUnit) === normalizedUnit(event.target.value) ||
                                      (!line.materialId && !line.detectedUnit)
                                    ),
                                  })
                                }
                              >
                                <option value="">Select unit</option>
                                {unitChoices(line).map((unit) => <option key={unit} value={unit}
                                  disabled={Boolean(line.materialId && mode === "inventory" && normalizedUnit(unit) !== normalizedUnit(line.unit))}>{unit}</option>)}
                              </select>
                          </label>
                          <label className="field">
                            Unit cost (₹)
                            <input
                              type="number"
                              min="0"
                              step=".01"
                              value={line.unitCost}
                              disabled={locked}
                              onChange={(event) =>
                                editLine(line.key, {
                                  unitCost: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label className="field">
                            Tax %
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step=".01"
                              value={line.taxPercent}
                              disabled={locked}
                              onChange={(event) =>
                                editLine(line.key, {
                                  taxPercent: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label className="field pbi-line-total">
                            Line subtotal (₹)
                            <input
                              type="number"
                              min="0"
                              step=".01"
                              value={line.lineTotal}
                              disabled={locked}
                              onChange={(event) =>
                                editLine(line.key, {
                                  lineTotal: event.target.value,
                                })
                              }
                            />
                          </label>
                        </div>
                        {mode === "inventory" && !line.unitConfirmed && (
                          <label className="pbi-unit-confirm">
                            <input
                              type="checkbox"
                              checked={line.unitConfirmed}
                              disabled={locked}
                              onChange={(event) =>
                                editLine(line.key, {
                                  unitConfirmed: event.target.checked,
                                })
                              }
                            />
                            <span>
                              {line.detectedUnit && line.unit ? <>Detected unit: <b>{line.detectedUnit}</b>; stock
                              unit: <b>{line.unit}</b>. I converted the quantity
                              above to {line.unit}.</> : "Choose the unit printed on the bill and verify the quantity before receiving stock."}
                            </span>
                          </label>
                        )}
                      </article>
                    ))}
                  </div>
                  {!lines.length && (
                    <div className="pbi-empty-lines">
                      No item rows yet. Add each bill item manually using the
                      original image.
                    </div>
                  )}
                  <div className="pbi-stock-effect">
                    {mode === "inventory" ? (
                      <>
                        <Package size={15} />
                        <span>
                          {mapped} mapped to existing materials · {newMaterials}{" "}
                          new materials on receipt
                        </span>
                      </>
                    ) : (
                      <>
                        <ReceiptText size={15} />
                        <span>Expense-only record · no inventory effect</span>
                      </>
                    )}
                  </div>
                  <div className="pbi-reconciliation">
                    <div className="pbi-totals-explanation">
                      <h4>Reconcile with the bill</h4>
                      <p>
                        Individual reviewed item rows determine stock. Printed
                        “total quantity” summaries are not imported.
                      </p>
                      <div>
                        <span>Reviewed line subtotal</span>
                        <strong>{money(subtotal)}</strong>
                      </div>
                      <div>
                        <span>Tax from item rates</span>
                        <strong>{money(lineTax)}</strong>
                      </div>
                      {totalTax !== lineTax && (
                        <small className="pbi-tax-note">
                          The entered bill tax differs from the item tax rates.
                          Review the tax values before confirming.
                        </small>
                      )}
                    </div>
                    <div className="pbi-total-fields">
                      <label className="field">
                        Bill tax (₹)
                        <input
                          type="number"
                          min="0"
                          step=".01"
                          value={tax}
                          disabled={locked}
                          onChange={(event) => {
                            setTax(event.target.value);
                            changeReview();
                          }}
                        />
                      </label>
                      <label className="field">
                        Round-off (₹)
                        <input
                          type="number"
                          step=".01"
                          value={roundOff}
                          disabled={locked}
                          onChange={(event) => {
                            setRoundOff(event.target.value);
                            changeReview();
                          }}
                        />
                      </label>
                      <label className="field pbi-reviewed-total">
                        Reviewed bill total (₹)
                        <input
                          type="number"
                          min=".01"
                          step=".01"
                          value={printedTotal}
                          disabled={locked}
                          onChange={(event) => {
                            setPrintedTotal(event.target.value);
                            changeReview();
                          }}
                        />
                      </label>
                      <div
                        className={`pbi-variance ${variance === 0 ? "matched" : ""}`}
                      >
                        <span>
                          {variance === 0
                            ? "Bill total reconciles"
                            : "Difference to resolve"}
                        </span>
                        <strong>{money(Math.abs(variance))}</strong>
                      </div>
                      <label className="field">
                        Amount paid now (₹)
                        <input
                          type="number"
                          min="0"
                          max={expectedTotal / 100}
                          step=".01"
                          value={paid}
                          disabled={locked}
                          onChange={(event) => {
                            setPaid(event.target.value);
                            changeReview();
                          }}
                        />
                      </label>
                      <div className="pbi-record-total">
                        <span>Derived record total</span>
                        <strong>{money(expectedTotal)}</strong>
                      </div>
                      <div className="pbi-payable">
                        <span>Unpaid balance</span>
                        <strong>
                          {money(Math.max(0, expectedTotal - rupees(paid)))}
                        </strong>
                      </div>
                    </div>
                  </div>
                  {(variance !== 0 || roundOffPaise !== 0) && (
                    <label className="field pbi-reconciliation-reason">
                      Reason for rounding / total difference
                      <textarea
                        required
                        maxLength={500}
                        value={reconciliationReason}
                        disabled={locked}
                        placeholder="Explain the difference checked against the original bill"
                        onChange={(event) => {
                          setReconciliationReason(event.target.value);
                          changeReview();
                        }}
                      />
                      <small>
                        The saved record uses the derived total shown above. The
                        printed total and explanation are retained for review.
                      </small>
                    </label>
                  )}
                  <button
                    className="pbi-raw-toggle"
                    type="button"
                    aria-expanded={rawTextOpen}
                    onClick={() => setRawTextOpen(!rawTextOpen)}
                  >
                    <FileText size={15} />
                    Original detected text
                    <ChevronDown
                      size={15}
                      className={rawTextOpen ? "expanded" : ""}
                    />
                  </button>
                  {rawTextOpen && (
                    <pre className="pbi-raw-text">
                      {draft.rawText ||
                        "No text was returned by the recognition service."}
                    </pre>
                  )}
                  <label className="pbi-review-confirm">
                    <input
                      type="checkbox"
                      checked={reviewed}
                      disabled={locked}
                      onChange={(event) => {
                        setReviewed(event.target.checked);
                        setError("");
                      }}
                    />
                    <span>
                      I reviewed the bill image, item quantities, material
                      units, prices, tax and total.{" "}
                      {mode === "inventory"
                        ? "These reviewed rows may now update inventory."
                        : "This bill should be recorded as an expense without changing inventory."}
                    </span>
                  </label>
                </>
              )}
            </main>
          </div>
        )}
        {result ? (
          <footer className="pbi-footer pbi-success-footer">
            <button className="button primary" type="button" onClick={close}>
              Done
              <ArrowRight size={16} />
            </button>
          </footer>
        ) : (
          <footer className="pbi-footer">
            <div>
              {draft ? (
                <>
                  <span>
                    {mode === "inventory"
                      ? "Inventory is unchanged until confirmation"
                      : "Expense is not saved until confirmation"}
                  </span>
                  <strong>{money(expectedTotal)}</strong>
                </>
              ) : (
                <span>
                  Upload a clear bill image to begin. Every value can be
                  reviewed.
                </span>
              )}
            </div>
            <button
              className="button secondary"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            {draft && (
              <button
                className="button primary"
                disabled={
                  receiveBusy ||
                  scanBusy ||
                  (!pending &&
                    (!reviewed ||
                      invalidLines ||
                      !lines.length ||
                      ((variance !== 0 || roundOffPaise !== 0) &&
                        !reconciliationReason.trim())))
                }
                onClick={receive}
              >
                {receiveBusy ? (
                  <Spinner label="Saving reviewed bill…" />
                ) : (
                  <>
                    {pending
                      ? "Retry receipt confirmation"
                      : mode === "inventory"
                        ? "Receive reviewed purchase"
                        : "Record reviewed expense"}
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}

export default PurchaseBillImport;
