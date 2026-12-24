import { calculateOutletGst } from "../server/gst-amounts.mjs";
import { extrasKey } from "../server/menu-extras.mjs";
import React, { useEffect, useId, useRef, useState } from "react";
import {
  X,
  LoaderCircle,
  CreditCard,
  Banknote,
  Smartphone,
  Printer,
  Check,
  ReceiptText,
  Eye,
  EyeOff,
} from "lucide-react";
import "./service-flow.css";
import UpiPaymentPanel, { SplitUpiQr } from "./UpiPaymentPanel.jsx";

export function isOpenTableBill(order) {
  return order?.status === "open" && order.orderType === "dine-in" && Boolean(order.tableId);
}

export function canAdjustTableBill(order) {
  return isOpenTableBill(order) && order.paymentStatus === "unpaid" && order.kitchenStatus === "ready" &&
    order.historyPolicy?.allowUnpaidEdits !== false;
}

export function isPosCheckout(order) {
  return !!order && order.source === "pos" && order.status === "open" && !order.tableId;
}

export function canPrintCollectionCopies(order) {
  return !!order.collectionToken && order.paymentStatus === "paid" && !order.voided && order.status !== "cancelled";
}

export function PasswordField(inputProps) {
  const inputId = useId();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="field">
      <label htmlFor={inputId}>Password</label>
      <div className="password-control">
        <input {...inputProps} id={inputId} type={visible ? "text" : "password"} spellCheck={false} autoCapitalize="none" />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-controls={inputId}
          disabled={inputProps.disabled}
          onClick={() => setVisible((shown) => !shown)}
        >
          <Icon size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export const money = (paise = 0) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: Number(paise) % 100 ? 2 : 0,
  }).format(Number(paise) / 100);
export const shortTime = (value) =>
  new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
export const sameId = (a, b) => String(a) === String(b);
export const statusLabel = (value) =>
  ({
    pending: "New ticket",
    preparing: "Preparing",
    ready: "Ready",
    open: "Open",
    closed: "Paid",
    cancelled: "Cancelled",
    unpaid: "Unpaid",
    paid: "Paid",
    "dine-in": "Dine-in",
    takeaway: "Takeaway",
    delivery: "Delivery",
  })[value] || value;
export const requestId = () => crypto.randomUUID();

export function Spinner({ label = "Loading" }) {
  return (
    <span className="spinner-label">
      <LoaderCircle size={17} className="spin" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Modal({ title, description, children, footer, onClose, wide = false, className = "" }) {
  const titleId = useId();
  const descriptionId = useId();
  const ref = useRef(null);
  const onCloseRef=useRef(onClose);
  useEffect(()=>{onCloseRef.current=onClose;},[onClose]);
  useEffect(() => {
    const previous = document.activeElement;
    const focusable = () => [
      ...(ref.current?.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      ) || []),
    ].filter((element) => !element.closest('[hidden]'));
    focusable()[0]?.focus();
    const handle = (event) => {
      const activeDialog = document.activeElement?.closest('[role="dialog"]');
      if (event.defaultPrevented || (activeDialog && activeDialog !== ref.current)) return;
      if (event.key === "Escape") onCloseRef.current();
      if (event.key === "Tab") {
        const nodes = focusable();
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
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        ref={ref}
        className={`modal ${wide ? "modal-wide" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <header className="modal-header">
          <div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </section>
    </div>
  );
}

export function PaymentModal({
  order: initialOrder,
  outlet,
  api,
  outletId,
  onClose,
  onPaid,
  onPrint,
}) {
  const [order, setOrder] = useState(initialOrder);
  const [rewardsBusy, setRewardsBusy] = useState(false);
  const [rewardsDirty, setRewardsDirty] = useState(false);
  const [method, setMethod] = React.useState("cash");
  const [preview, setPreview] = React.useState(false);
  const previewButton = useRef(null);
  const backToPayment = () => {
    setPreview(false);
    requestAnimationFrame(() => previewButton.current?.focus());
  };
  const [split, setSplit] = React.useState(false);
  const [confirmedSplit, setConfirmedSplit] = React.useState(null);
  const [payments, setPayments] = React.useState([
    { method: "cash", amount: (order.totalPaise / 100).toFixed(2) },
  ]);
  const [busy, setBusy] = React.useState(false),
    [pending, setPending] = React.useState(false),
    [error, setError] = React.useState("");
  const id = useRef(requestId()),
    attempt = useRef(null);
  const [upiManualReady,setUpiManualReady]=React.useState(false),[upiGatewayPending,setUpiGatewayPending]=React.useState(false),[gatewayChecked,setGatewayChecked]=React.useState(false);
  useEffect(()=>{
    let alive=true;const controller=new AbortController();
    setGatewayChecked(false);
    api(`/api/orders/${order.id}/cashfree?outletId=${encodeURIComponent(outletId)}`,{signal:controller.signal}).then(result=>{if(!alive)return;const active=result.intent&&["creating","active","reconcile","paid"].includes(result.intent.status);if(active){setMethod("upi");setUpiGatewayPending(true);}setGatewayChecked(true);}).catch(err=>{if(alive&&err.name!=="AbortError")setError("Payment status could not be checked. Close this window and reopen it before recording another payment.");});
    return()=>{alive=false;controller.abort();};
  },[api,outletId,order.id]);
  const close = React.useCallback(() => {
    if (!busy && !rewardsBusy) onClose();
  }, [busy, rewardsBusy, onClose]);
  const paymentLocked = busy || rewardsBusy || rewardsDirty || !gatewayChecked || upiGatewayPending;
  function applyRewards(saved) {
    setOrder(saved);
    setSplit(false);
    setConfirmedSplit(null);
    setPayments([{method: "cash", amount: (saved.totalPaise / 100).toFixed(2)}]);
    setUpiManualReady(false);
    attempt.current = null;
    id.current = requestId();
  }
  const recorded = payments.reduce(
    (sum, payment) => sum + Math.round(Number(payment.amount || 0) * 100),
    0,
  );
  const difference = order.totalPaise - recorded;
  const splitUpiAmount = split ? payments.filter(payment => payment.method === 'upi')
    .reduce((sum, payment) => sum + Math.round(Number(payment.amount || 0) * 100), 0) : 0;
  const splitReview = JSON.stringify([outletId, order.id, order.revision, payments]);
  const needsSplitConfirmation = splitUpiAmount > 0 && confirmedSplit !== splitReview;
  function enableSplit(enabled) {
    setSplit(enabled);
    setConfirmedSplit(null);
    setError("");
    if (enabled) {
      const first = Math.floor(order.totalPaise / 2);
      setPayments([
        { method: "cash", amount: (first / 100).toFixed(2) },
        {
          method: "upi",
          amount: ((order.totalPaise - first) / 100).toFixed(2),
        },
      ]);
    }
  }
  async function pay() {
    if (paymentLocked || (!pending && needsSplitConfirmation) || (!split && method === "upi" && !upiManualReady)) return;
    if (
      split &&
      (!payments.length ||
        payments.some(
          (payment) =>
            !Number.isFinite(Number(payment.amount)) ||
            Number(payment.amount) <= 0,
        ) ||
        difference !== 0)
    ) {
      setError(
        "Split amounts must be positive and add up exactly to the bill total.",
      );
      return;
    }
    setBusy(true);
    setError("");
    if (!attempt.current)
      attempt.current = {
        outletId,
        commandId: id.current,
        revision: order.revision,
        expectedTotalPaise: order.totalPaise,
        ...(split
          ? {
              payments: payments.map((payment) => ({
                method: payment.method,
                amountPaise: Math.round(Number(payment.amount) * 100),
              })),
            }
          : { method }),
      };
    try {
      const { order: saved } = await api(`/api/orders/${order.id}/pay`, {
        method: "POST",
        body: attempt.current,
      });
      onPrint(canPrintCollectionCopies(saved) ? "counter-pack" : "receipt", saved);
      await onPaid(saved);
    } catch (err) {
      const uncertain = !err.status || err.status >= 500;
      setPending(uncertain);
      if (!uncertain) {
        attempt.current = null;
        id.current = requestId();
      }
      setError(
        uncertain
          ? `${err.message} Retry to confirm the same payment record.`
          : err.message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={preview ? "Bill preview" : "Settle the bill"}
      className={preview ? "bill-preview-modal" : ""}
      onClose={preview ? backToPayment : close}
      footer={
        preview ? <BillPreviewActions order={order} onPrint={onPrint} onBack={backToPayment} backLabel="Back to payment" /> : <>
          <button
            className="button secondary"
            disabled={busy}
            ref={previewButton}
            onClick={() => setPreview(true)}
          >
            <ReceiptText size={16} />
            Preview bill
          </button>
          <button
            className="button primary"
            disabled={paymentLocked || (!split && method === "upi" && !upiManualReady) || (!pending && split && (difference !== 0 || needsSplitConfirmation))}
            onClick={pay}
          >
            {busy ? (
              <Spinner label="Recording…" />
            ) : (
              <>
                <Check size={17} />
                {pending ? "Retry payment record" : "Record payment & print"}
              </>
            )}
          </button>
        </>
      }
    >
      {preview && <BillPreviewContent order={order} outlet={outlet} />}
      <div hidden={preview}>
      <div className="payment-total">
        <span>
          {order.number} · {order.tableName || statusLabel(order.orderType)}
        </span>
        <strong>{money(order.totalPaise)}</strong>
        <span>Total amount due</span>
      </div>
      {outlet.loyaltyEnabled && order.source === "pos" && <CustomerRewards
        {...{api, outletId, order}} disabled={busy || pending || !gatewayChecked || upiGatewayPending}
        onBusy={setRewardsBusy} onDirty={setRewardsDirty} onApplied={applyRewards}/>}
      <label className="split-toggle">
        <span>Split payment across methods</span>
        <input
          type="checkbox"
          checked={split}
          disabled={paymentLocked || pending}
          onChange={(event) => enableSplit(event.target.checked)}
        />
      </label>
      {!split ? (
        <>
          <label className="field-label">Payment method</label>
          <div className="payment-methods">
            {[
              ["cash", Banknote, "Cash"],
              ["upi", Smartphone, "UPI"],
              ["card", CreditCard, "Card"],
            ].map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                className={`payment-method ${method === value ? "selected" : ""}`}
                aria-pressed={method === value}
                disabled={paymentLocked || pending}
                onClick={() => {
                  if (method === value) return;
                  setMethod(value);
                  setUpiManualReady(false);
                  if(value==="upi")setUpiGatewayPending(true);
                  id.current = requestId();
                }}
              >
                <Icon size={22} />
                {label}
              </button>
            ))}
          </div>
          {method === "upi" && !rewardsDirty && !rewardsBusy && <UpiPaymentPanel {...{order,api,outletId}} onManualReady={setUpiManualReady} onGatewayPending={setUpiGatewayPending} onVerified={async saved=>{await onPaid(saved);onPrint(canPrintCollectionCopies(saved) ? "counter-pack" : "receipt", saved);}}/>}
        </>
      ) : (
        <div className="split-payments">
          {payments.map((payment, index) => (
            <div className="split-payment-row" key={index}>
              <label className="field">
                Method
                <select
                  value={payment.method}
                  disabled={busy || pending}
                  onChange={(event) =>
                    setPayments(
                      payments.map((row, at) =>
                        at === index
                          ? { ...row, method: event.target.value }
                          : row,
                      ),
                    )
                  }
                >
                  {["cash", "card", "upi"].map((value) => (
                    <option key={value} value={value}>
                      {value.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Amount (₹)
                <input
                  type="number"
                  min=".01"
                  step=".01"
                  value={payment.amount}
                  disabled={busy || pending}
                  onChange={(event) =>
                    setPayments(
                      payments.map((row, at) =>
                        at === index
                          ? { ...row, amount: event.target.value }
                          : row,
                      ),
                    )
                  }
                />
              </label>
              <button
                className="icon-button"
                aria-label={`Remove payment ${index + 1}`}
                disabled={busy || pending || payments.length <= 2}
                onClick={() =>
                  setPayments(payments.filter((_, at) => at !== index))
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {payments.length < 5 && (
            <button
              className="button ghost"
              disabled={busy || pending}
              onClick={() =>
                setPayments([...payments, { method: "card", amount: "" }])
              }
            >
              + Add payment method
            </button>
          )}
          <div
            className={`split-balance ${difference === 0 ? "balanced" : ""}`}
          >
            <span>
              {difference < 0 ? "Over the bill total" : "Remaining to allocate"}
            </span>
            <strong>{money(Math.abs(difference))}</strong>
          </div>
          {splitUpiAmount > 0 && splitUpiAmount <= order.totalPaise && <SplitUpiQr {...{ order, api, outletId }}
            amount={splitUpiAmount} disabled={busy || pending} confirmed={confirmedSplit === splitReview}
            onConfirm={checked => setConfirmedSplit(checked ? splitReview : null)} />}
        </div>
      )}
      <p className="inline-note">
        Confirm funds received for cash, card, split or manual UPI payments. Cashfree payments are recorded after provider verification.
      </p>
      {error && (
        <div role="alert" className="error-message">
          {error}
        </div>
      )}
      </div>
    </Modal>
  );
}

function BillPreviewActions({ order, onPrint, onBack, onEdit, backLabel }) {
  return <>
    <button className="button secondary" onClick={onBack}>{backLabel}</button>
    {onEdit && <button className="button secondary" onClick={onEdit}>Edit open bill</button>}
    <button className="button primary" onClick={() => onPrint("receipt", order)}>
      <Printer size={16} /> Print bill
    </button>
  </>;
}

function BillPreviewContent({ order, outlet }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <div className="bill-preview-content" ref={heading} tabIndex={-1}>
    <ReceiptCopy order={order} outlet={outlet} />
  </div>;
}

export function BillPreviewModal({ order, outlet, onClose, onEdit, onPrint }) {
  return <Modal title="Bill preview" className="bill-preview-modal" onClose={onClose}
    footer={<BillPreviewActions order={order} onPrint={onPrint} onBack={onClose} onEdit={onEdit} backLabel="Back to bill" />}>
    <BillPreviewContent order={order} outlet={outlet} />
  </Modal>;
}

export function PrintSheet({ job }) {
  if (!job) return null;
  const { type, order, outlet } = job;
  if (type === "kot" && (order.fulfillment === "prepacked" || (!order.ticketId && !order.kitchenTickets?.length))) return null;
  if (type === "counter-pack" && !canPrintCollectionCopies(order)) return null;
  return <section className="print-sheet" aria-hidden="true">
    <PrintCopy type={type === "counter-pack" ? "receipt" : type} order={order} outlet={outlet} />
    {type === "counter-pack" && <PrintCopy type="token" order={order} outlet={outlet} />}
  </section>;
}

function PrintCopy({type, order, outlet}) {
  if (type === "receipt") return <ReceiptCopy order={order} outlet={outlet} />;
  const ticket = type === "kot" ? (order.ticketId ? order : order.kitchenTickets?.at(-1)) : null;
  const printedItems = ticket ? ticket.items : order.items;
  if(type==="credit") {
    const credit=order.creditNote;if(!credit)return null;
    return <article className="print-copy" data-print-copy="local-credit"><h1>Plateora</h1><p>{outlet?.name}</p><h2>Local full-credit record</h2><p>{credit.number} · Original bill {order.number}</p><p>Issued {credit.date} · {credit.actor?.name}</p><hr/><p>{credit.reason}</p><div><span>Credited value excluding tax</span><span>{money(credit.taxablePaise)}</span></div><div><span>Credited tax</span><span>{money(credit.taxPaise)}</span></div><div className="print-total"><strong>Full local credit</strong><strong>{money(credit.amountPaise)}</strong></div><p>Original receipt and payment retained. Customer refund handled separately.</p></article>;
  }
  if (type === "token") return <article className="print-copy bill-document collection-token" data-print-copy="collection-token">
    <header className="bill-identity">
      <h3>{outlet?.receiptIdentity?.brandName || outlet?.name || "Plateora"}</h3>
      <p>Collection token</p>
      <p className="token-number">{order.collectionToken || order.number}</p>
      {order.serviceWorkflow === "food-court" && <p>{order.orderType === "takeaway" ? "Takeaway · Pack for pickup" : "Dine-in · Serve on a plate"}</p>}
      <BillDate date={order.paidAt || order.createdAt} />
    </header>
    <table className="bill-items">
      <thead><tr><th scope="col">S.No.</th><th scope="col">Item name</th><th scope="col">Qty</th></tr></thead>
      <tbody>{groupBillItems(order.items).map((item, index) => <tr key={item.id}>
        <td>{index + 1}</td><td>{item.name}<ItemExtraNames item={item}/></td><td>{item.quantity}</td>
      </tr>)}</tbody>
    </table>
  </article>;
  return (
    <article className="print-copy" data-print-copy="kitchen-ticket">
      <h1>Plateora</h1>
      <p>{outlet?.name}</p>
      <p>{outlet?.address}</p>
      {order.voided&&<p>VOIDED LOCALLY · {order.creditNote?.number} · Original payment record</p>}
      <hr />
      <h2>Kitchen order ticket</h2>
      <p>
        <b>{order.number}</b> ·{" "}
        {order.tableName || statusLabel(order.orderType)}
      </p>
      {ticket && !order.ticketId && <p>{ticket.number} · Latest item batch only</p>}
      {order.customerName && <p>Customer / group: {order.customerName}</p>}
      <p>Taken by: {order.createdBy?.name || "Not recorded"}</p>
      <p>
        {new Date(ticket?.createdAt || order.createdAt).toLocaleString(
          "en-IN",
          {
            timeZone: "Asia/Kolkata",
          },
        )}
      </p>
      <hr />
      <table className="kot-print-items">
        <thead>
          <tr>
            <th scope="col">S.No</th>
            <th scope="col">Item Name</th>
            <th scope="col">QTY</th>
          </tr>
        </thead>
        <tbody>
          {printedItems.map((item, index) => (
            <tr key={item.id}>
              <td>{index + 1}</td>
              <td>
                {item.name}
                <ItemExtraNames item={item}/>
                {(order.orderType === "takeaway" || item.takeawayAddon) && <small>{item.preparationMode === "packing" ? "Pack only" : "Cook & pack"}</small>}
                {item.preparationMode === "plating" && <small>Plate &amp; serve</small>}
                {item.description && <small>{item.description}</small>}
                {item.notes && <small>Note: {item.notes}</small>}
              </td>
              <td>{item.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {printableOrderNote(order) && <p>Note: {printableOrderNote(order)}</p>}
    </article>
  );
}

function printableOrderNote(order) {
  const internalSimulationNote = /^(Simulated \S+ order \S+|Simulated order — no live delivery platform is connected\.)$/i;
  return order.source === 'simulation' && internalSimulationNote.test(order.notes) ? '' : order.notes;
}

export function billAmountRows({
  items = [], subtotalPaise, discountPaise = 0, packagingFeePaise = 0, deliveryFeePaise = 0,
  taxPaise = 0, cgstPaise, sgstPaise, unallocatedTaxPaise, taxablePaise, taxMode, taxConfig,
  baseSubtotalPaise, packagingTaxablePaise, roundOffPaise = 0, loyaltyPoints = 0,
}) {
  const inclusive = taxMode === "inclusive";
  const itemValue = inclusive ? baseSubtotalPaise ?? subtotalPaise : subtotalPaise;
  const packing = inclusive
    ? packagingTaxablePaise ?? items.reduce((sum, item) => sum + (item.packagingTaxablePaise || 0), 0)
    : packagingFeePaise;
  const delivery = inclusive ? calculateOutletGst(deliveryFeePaise, taxConfig).taxablePaise : deliveryFeePaise;
  const discount = inclusive
    ? itemValue + packing + delivery - taxablePaise
    : discountPaise;

  const rows = [["Item Value", money(itemValue)]];
  if (packagingFeePaise > 0) rows.push(["Packaging fee", money(packing)]);
  if (deliveryFeePaise > 0) rows.push(["Delivery fee", money(delivery)]);
  if (taxPaise > 0) {
    const split = !(unallocatedTaxPaise > 0) && cgstPaise != null && sgstPaise != null &&
      cgstPaise + sgstPaise === taxPaise;
    if (split) rows.push(["CGST", money(cgstPaise)], ["SGST", money(sgstPaise)]);
    else rows.push([unallocatedTaxPaise > 0 ? "Tax" : "GST", money(taxPaise)]);
  }
  if (discount > 0) rows.push(["Discount", "−" + money(discount)]);

  if (roundOffPaise !== 0) {
    rows.push(["Round-off", `${roundOffPaise > 0 ? "+" : ""}${money(roundOffPaise)}`]);
  }
  if (loyaltyPoints > 0) rows.push(["Rewards redeemed", "−" + money(loyaltyPoints * 100)]);
  return rows;
}

function CustomerRewards({api, outletId, order, disabled, onBusy, onDirty, onApplied}) {
  const [phone, setPhone] = useState(order.customerPhone || "");
  const [name, setName] = useState(order.customerName || "");
  const [points, setPoints] = useState(String(order.loyaltyPoints || ""));
  const [customer, setCustomer] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(Boolean(order.customerPhone));

  function reset() {
    setPhone(order.customerPhone || "");
    setName(order.customerName || "");
    setPoints(String(order.loyaltyPoints || ""));
    setCustomer(null);
    setError("");
    onDirty(false);
  }

  async function request(save) {
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (save) {
        const result = await api(`/api/orders/${order.id}/loyalty`, {
          method: "POST",
          body: {outletId, commandId: requestId(), revision: order.revision, phone, name, points: Number(points || 0)},
        });
        onApplied(result.order);
        onDirty(false);
      } else {
        const params = new URLSearchParams({outletId, phone, orderId: order.id});
        const found = await api(`/api/customers?${params}`);
        setPhone(found.phone);
        setName(found.name || name);
        setCustomer(found);
        onDirty(true);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  const pointsLimit = Math.floor((order.totalPaise + (order.loyaltyPoints || 0) * 100) / 100);
  return <section className="payment-rewards">
    <button className="button secondary" type="button" aria-expanded={open} disabled={busy}
      onClick={() => { if (open) reset(); setOpen(!open); }}>Customer rewards{order.customerPhone ? ` · ${order.customerPhone}` : ""}</button>
    {open && <fieldset disabled={disabled || busy}>
      <div className="reward-fields">
        <label className="field">Mobile number (optional)<input type="tel" value={phone}
          onChange={event => {setPhone(event.target.value);setCustomer(null);setPoints("");onDirty(true);}}/></label>
        <label className="field">Customer name (optional)<input value={name} maxLength={120}
          onChange={event => {setName(event.target.value);onDirty(true);}}/></label>
        <label className="field">Points to redeem<input type="number" min="0" step="1"
          max={Math.min(customer?.points ?? order.loyaltyPoints ?? 0, pointsLimit)} value={points}
          disabled={!customer && !order.loyaltyPoints}
          onChange={event => {setPoints(event.target.value);onDirty(true);}}/></label>
      </div>
      <div className="reward-actions">
        <button className="button secondary" type="button" disabled={!phone.trim()} onClick={() => request(false)}>Check points</button>
        <button className="button secondary" type="button" onClick={() => request(true)}>Apply customer &amp; points</button>
        <button className="button text-button" type="button" onClick={reset}>Discard unsaved changes</button>
      </div>
      {customer && <small>{customer.points} points available · up to {Math.min(customer.points, pointsLimit)} on this bill</small>}
      {order.customerPhone && <small>This bill earns {Math.floor(order.totalPaise / 2500)} points after payment.</small>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </fieldset>}
  </section>;
}

function BillDate({ date }) {
  if (!date) return null;
  return <p><time dateTime={date}>{new Date(date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</time></p>;
}

export function dineInBeforeTakeaway(items) {
  const packedDishes = new Set(items.filter(item => item.takeawayAddon).map(item => item.menuItemId));
  const byDish = new Map();
  for (const item of items) {
    const key = packedDishes.has(item.menuItemId) ? item.menuItemId : item;
    if (!byDish.has(key)) byDish.set(key, []);
    byDish.get(key).push(item);
  }
  return [...byDish.values()].flatMap(lines => [
    ...lines.filter(item => !item.takeawayAddon),
    ...lines.filter(item => item.takeawayAddon),
  ]);
}

export function ItemExtraNames({ item }) {
  return item.extras?.length ? <small>Extra · {item.extras.map(extra => extra.name).join(", ")}</small> : null;
}

export function groupBillItems(items) {
  const groups = new Map();
  for (const item of items) {
    const key=JSON.stringify([
      item.menuItemId??item.id,item.name,item.pricePaise,item.notes||'',
      item.takeawayAddon ? null : item.preparationMode,Boolean(item.takeawayAddon),item.taxMode,item.taxBps,item.cgstBps,item.sgstBps,
      item.taxBreakdownSource,item.packagingRatePaise,item.offerUnitPaise,extrasKey(item.extras),
    ]);
    const existing=groups.get(key);
    if(existing){existing.quantity+=item.quantity;existing.lines.push(item);}
    else groups.set(key,{...item,lines:[item]});
  }
  return dineInBeforeTakeaway([...groups.values()]);
}

export function BillItemsTable({items, label, showPreparation = false, actions}) {
  return (
    <table className="bill-items" aria-label={label}>
      <thead><tr><th scope="col">S.No.</th><th scope="col">Item name</th><th scope="col">Qty</th><th scope="col">Rate</th><th scope="col">Amount</th>{actions && <th scope="col">Actions</th>}</tr></thead>
      <tbody>{groupBillItems(items).map((item, index) => <tr key={item.id}>
        <td>{index + 1}</td>
        <td>{item.name}<ItemExtraNames item={item}/>{item.takeawayAddon&&<small>Takeaway</small>}{showPreparation && item.preparationMode === "counter" && <small>Counter item</small>}{item.notes && <small>{item.notes}</small>}</td>
        <td>{item.quantity}</td>
        <td>{money(item.pricePaise)}</td>
        <td>{money(item.pricePaise * item.quantity)}</td>
        {actions && <td>{actions(item)}</td>}
      </tr>)}</tbody>
    </table>
  );
}

function ReceiptCopy({ order, outlet }) {
  const identity = outlet?.receiptIdentity;
  const brand = identity?.brandName || outlet?.name || 'Plateora';
  const paid = order.paymentStatus === 'paid';
  const cancelled = order.status === 'cancelled';
  const datedAt = paid ? order.paidAt || order.createdAt : order.createdAt;

  return <article className="print-copy bill-document" data-print-copy="customer-receipt">
    <header className="bill-identity">
      <h3>{brand}</h3>
      {outlet?.address && <p>{outlet.address}</p>}
      {identity?.phone && <p>Mobile: {identity.phone}</p>}
      {outlet?.name && outlet.name !== brand && <p>{outlet.name}</p>}
      {identity?.email && <p>{identity.email}</p>}
      {identity?.website && <p>{identity.website}</p>}
      {order.taxConfig?.enabled && order.taxConfig.gstin && <p>GSTIN: {order.taxConfig.gstin}</p>}
    </header>
    <section className="bill-reference">
      <strong className="bill-document-status" data-paid={paid && !order.voided}>
        {order.voided ? 'Voided receipt' : cancelled ? 'Cancelled bill' : paid ? 'Payment receipt' : 'Draft bill'}
      </strong>
      <BillDate date={datedAt} />
      <p>Bill no. <b>{order.number}</b></p>
      {order.voided && <p>Local credit {order.creditNote?.number} · Original payment record</p>}
      {order.customerName && <p>Customer / group: {order.customerName}</p>}
    </section>
    <BillItemsTable items={order.items} />
    {printableOrderNote(order) && <p className="bill-note">Note: {printableOrderNote(order)}</p>}
    <dl className="bill-totals">
      {billAmountRows(order).map(([label, amount]) => <BillAmount key={label} label={label} amount={amount} />)}
      <BillAmount label="Grand Total" amount={money(order.totalPaise)} className="print-total" />
    </dl>
    {paid && <footer className="bill-payment">
      <p>Payment recorded: {order.paymentMethod?.toUpperCase() || 'PAID'}</p>
      {order.payments?.length > 1 && order.payments.map((payment, index) =>
        <p key={index}>{payment.method.toUpperCase()} · {money(payment.amountPaise)}</p>)}
      {order.paymentVerification?.verified && <p>{order.paymentVerification.mode === 'sandbox' ? 'TEST PAYMENT · Cashfree sandbox' : 'Cashfree verified UPI'} · {order.paymentVerification.paymentId}</p>}
    </footer>}
    <p className="bill-thanks">Thank you. Visit again!</p>
  </article>;
}

function BillAmount({ label, amount, className }) {
  return <div className={className}><dt>{label}</dt><dd>{amount}</dd></div>;
}
