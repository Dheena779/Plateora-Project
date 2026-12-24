import React, { useCallback, useRef, useState } from "react";
import { Modal, Spinner, money, requestId } from "./ui.jsx";

export default function BillAdjustment({
  order,
  api,
  outletId,
  onClose,
  onSaved,
  allowDiscount = true,
  allowRoundOff = true,
  initialRoundMode,
}) {
  const [type, setType] = useState(allowDiscount ? (order.discountType || "percent") : "roundoff"),
    [value, setValue] = useState(order.discountType === "fixed" ? String(order.discountValue / 100) : order.discountType ? String(order.discountValue) : ""),
    [reason, setReason] = useState("");
  const [mode, setMode] = useState(
    initialRoundMode || (order.roundOffMode === "none" ? "nearest" : order.roundOffMode || "nearest"),
  );
  const [target, setTarget] = useState(
    Math.round((order.unroundedTotalPaise ?? order.totalPaise) / 100).toFixed(
      2,
    ),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const command = useRef(requestId()),
    close = useCallback(() => {
      if (!busy) onClose();
    }, [busy, onClose]);
  const base =
    order.unroundedTotalPaise ?? order.totalPaise - (order.roundOffPaise || 0);
  const adjustment =
    type === "roundoff"
      ? mode === "none"
        ? 0
        : mode === "manual"
          ? Math.round(Number(target) * 100) - base
          : Math.round(base / 100) * 100 - base
      : 0;
  const change = (setter, value) => {
    setter(value);
    command.current = requestId();
    setError("");
  };
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const rounded = type === "roundoff";
      const body = {
        outletId,
        commandId: command.current,
        revision: order.revision,
        reason: reason.trim(),
        ...(rounded
          ? {
              mode,
              ...(mode === "manual"
                ? { targetPaise: Math.round(Number(target) * 100) }
                : {}),
            }
          : {
              type,
              value:
                type === "fixed"
                  ? Math.round(Number(value) * 100)
                  : Number(value),
            }),
      };
      const { order: updated } = await api(
        `/api/orders/${order.id}/${rounded ? "roundoff" : "discount"}`,
        { method: "POST", body },
      );
      await onSaved(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Discount & round-off"
      onClose={close}
      footer={
        <>
          <button className="button secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="button primary"
            form="bill-adjustment-form"
            disabled={busy}
          >
            {busy ? (
              <Spinner label="Applying…" />
            ) : type === "roundoff" ? (
              "Apply round-off"
            ) : (
              "Apply discount"
            )}
          </button>
        </>
      }
    >
      <p className="op-form-help">
        {order.number} · Subtotal {money(order.subtotalPaise)} · Tax{" "}
        {money(order.taxPaise)}
      </p>
      <form id="bill-adjustment-form" className="op-form-grid" onSubmit={save}>
        <label className="field op-field-full">
          Adjustment type
          <select
            aria-label="Adjustment type"
            value={type}
            disabled={busy}
            onChange={(event) => change(setType, event.target.value)}
          >
            {allowDiscount && <option value="percent">% Off</option>}
            {allowDiscount && <option value="fixed">₹ Less</option>}
            {allowRoundOff && <option value="roundoff">Round off final bill</option>}
          </select>
        </label>
        {type !== "roundoff" ? (
          <label className="field op-field-full">
            {type === "percent" ? "Percentage" : "Amount (₹)"}
            <input
              type="number"
              required
              min="0"
              max={type === "percent" ? 100 : order.items.filter(item => !item.offerUnitPaise).reduce((sum,item) => sum + item.pricePaise * item.quantity,0) / 100}
              step=".01"
              disabled={busy}
              value={value}
              onChange={(event) => change(setValue, event.target.value)}
            />
          </label>
        ) : (
          <>
            <label className="field op-field-full">
              Rounding method
              <select
                aria-label="Rounding method"
                value={mode}
                disabled={busy}
                onChange={(event) => change(setMode, event.target.value)}
              >
                <option value="nearest">Nearest whole rupee</option>
                <option value="manual">Set final amount</option>
                <option value="none">Remove round-off</option>
              </select>
            </label>
            {mode === "manual" && (
              <label className="field op-field-full">
                Final payable (₹)
                <input
                  type="number"
                  required
                  min={Math.max(0, base / 100 - 10)}
                  max={base / 100 + 10}
                  step=".01"
                  value={target}
                  disabled={busy}
                  onChange={(event) => change(setTarget, event.target.value)}
                />
              </label>
            )}
            <div className="op-field-full payment-notice">
              <div>
                Before rounding <strong>{money(base)}</strong>
              </div>
              <div>
                Round-off{" "}
                <strong>
                  {adjustment > 0 ? "+" : ""}
                  {money(adjustment)}
                </strong>
              </div>
              <div>
                Grand Total <strong>{money(base + adjustment)}</strong>
              </div>
            </div>
          </>
        )}
        <label className="field op-field-full">
          {type === "roundoff" && mode !== "manual"
            ? "Reason (optional)"
            : "Reason"}
          <input
            required={type !== "roundoff" || mode === "manual"}
            maxLength={300}
            value={reason}
            disabled={busy}
            onChange={(event) => change(setReason, event.target.value)}
          />
        </label>
        <p className="inline-note op-field-full">
          {type === "roundoff"
            ? "Nearest whole rupee rounds down below 50 paise and up from 50 paise. Round-off adjusts the Grand Total after tax and discounts. A manually set amount can differ by up to ₹10 and resets if the bill amount changes."
            : "Discounts recalculate tax. Use zero to remove a discount."}
        </p>
        {error && (
          <div className="error-message op-field-full" role="alert">
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
