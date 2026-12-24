import RefreshButton from "./RefreshButton.jsx";
import AdaptiveActions from "./AdaptiveActions.jsx";
import React, { useCallback, useRef, useState } from "react";
import {
  Search,
  ArrowUpRight,
  Printer,
  ReceiptText,
  ShoppingBag,
  ChefHat,
  Clock3,
  Flame,
  Check,
  CheckCircle2,
  MoreHorizontal,
  Pencil,
  XCircle,
  Plus,
  Users,
  Truck,
  Utensils,
  Trash2,
} from "lucide-react";
import {
  Modal,
  BillPreviewModal,
  BillItemsTable,
  ItemExtraNames,
  PaymentModal,
  money,
  billAmountRows,
  canPrintCollectionCopies,
  canAdjustTableBill,
  isOpenTableBill,
  requestId,
  shortTime,
  Spinner,
  statusLabel,
} from "./ui.jsx";
import BillHistoryControls from "./BillHistoryControls.jsx";
import BillAdjustment from "./BillAdjustment.jsx";
import CurrentBillEditor from "./CurrentBillEditor.jsx";
import { RangeControls, WorkspaceState, useWorkspace } from "./WorkspaceKit.jsx";
import { presetRange } from "./DateRangePicker.jsx";
import { hasPlanFeature, isBusinessSupervisor } from '../server/plan-features.mjs';

function OrderTypeIcon({ type, size = 16 }) {
  const Icon =
    type === "dine-in" ? Utensils : type === "delivery" ? Truck : ShoppingBag;
  return <Icon size={size} />;
}
function canDeleteOrder(user, order) {
  const allowed = user.role === 'owner' || (user.permissions?.billing?.read && user.permissions?.billing?.write && user.permissions?.order_delete?.write);
  return allowed && order.status === 'open' && order.paymentStatus === 'unpaid' && order.historyPolicy?.allowUnpaidCancellations !== false;
}
function OrderDetail({
  order: savedOrder,
  data,
  onClose,
  onOpenOrder,
  onPrint,
  onPay,
  onCancel,
  onDelete,
  api,onRefresh,onNotice,
}) {
  const [preview, setPreview] = useState(false);
  const [manualRound, setManualRound] = useState(false);
  const [updatedOrder, setUpdatedOrder] = useState(null);
  const [saving, setSaving] = useState(false);
  const [discountDirty, setDiscountDirty] = useState(false);
  const [billError, setBillError] = useState("");
  const [lineEdit, setLineEdit] = useState(null);
  const attempt = useRef(null);
  const order = updatedOrder && updatedOrder.revision >= savedOrder.revision ? updatedOrder : savedOrder;
  const printableCollection = canPrintCollectionCopies(order);
  const collectionMessage = order.collectedAt
    ? `Collected · ${shortTime(order.collectedAt)} · ${order.collectedBy?.name || "Staff"}`
    : !printableCollection ? "Awaiting payment"
      : order.kitchenStatus !== "ready" ? "Paid · waiting for the kitchen" : "Ready for pickup";
  const canEditBill = order.status === "open" && (data.user.role === "owner" || data.user.permissions?.billing?.write);
  const canEditLines = canEditBill && order.paymentStatus === "unpaid" && order.fulfillment !== "prepacked" && order.historyPolicy?.allowUnpaidEdits !== false;
  const lineKitchenStatus = new Map(order.kitchenTickets?.flatMap(ticket =>
    ticket.items.map(item => [item.id, ticket.kitchenStatus])));
  const discountRights = hasPlanFeature(data.user,"discounts") && (data.user.role === "owner" || data.user.permissions?.discounts?.write);
  const canAdjust = canEditBill && order.historyPolicy?.allowUnpaidEdits !== false &&
    (!isOpenTableBill(order) || canAdjustTableBill(order));
  const allowsDiscount = canAdjust && discountRights && data.outlet.manualDiscountEnabled !== false;
  const allowsRoundOff = canAdjust && discountRights && data.outlet.manualRoundOffEnabled !== false;
  React.useEffect(() => {
    if (!allowsDiscount) setDiscountDirty(false);
  }, [allowsDiscount]);
  async function mutate(action, values, message) {
    if (!canEditBill || saving) return false;
    setSaving(true);
    setBillError("");
    const key = JSON.stringify([action, values]);
    if (attempt.current?.key !== key)
      attempt.current = {key, body: {...values, outletId: data.outlet.id, revision: order.revision, commandId: requestId()}};
    try {
      const {order: next} = await api(`/api/orders/${order.id}/${action}`, {method: "POST", body: attempt.current.body});
      attempt.current = null;
      setUpdatedOrder(next);
      onNotice(message);
      await onRefresh();
      return true;
    } catch (err) {
      if (err.status && err.status < 500) attempt.current = null;
      setBillError(err.message);
      if (err.status === 409) await onRefresh();
      return false;
    } finally {
      setSaving(false);
    }
  }
  const lineButtons = (item, label = item.name) => (
    <div className="bill-line-actions">
      <button type="button" className="icon-button" aria-label={'Edit quantity for '+label} title="Edit quantity" disabled={saving}
        onClick={() => setLineEdit({id:item.id,name:item.name,quantity:String(item.quantity)})}><Pencil size={15}/></button>
      <button type="button" className="icon-button danger-text" aria-label={'Remove '+label+' from bill'} title={order.items.length===1?"Cancel the order to remove its last item":"Remove from bill"}
        disabled={saving || order.items.length===1}
        onClick={() => setLineEdit({id:item.id,name:item.name,quantity:"0",remove:true})}><Trash2 size={15}/></button>
    </div>
  );
  function groupActions(group) {
    const editable=[], locked={ready:0,preparing:0};
    for (const line of group.lines) {
      const status=lineKitchenStatus.get(line.id);
      if(status==='ready')locked.ready+=line.quantity;
      else if(status&&status!=='pending')locked.preparing+=line.quantity;
      else editable.push(line);
    }
    const served=order.tableId?'Served':'Completed';
    return <div className="bill-group-actions">
      {locked.ready>0&&<small>{locked.ready<group.quantity?locked.ready+' ':''}{served}</small>}
      {locked.preparing>0&&<small>{locked.preparing<group.quantity?locked.preparing+' ':''}Preparation started</small>}
      {editable.length===1&&lineButtons(editable[0])}
      {editable.length>1&&<details>
        <summary>Edit portions</summary>
        {editable.map((line,index)=><div className="bill-group-portion" key={line.id}>
          <small>{index+1}. {line.quantity}×</small>
          {lineButtons(line,group.name+' · portion '+(index+1))}
        </div>)}
      </details>}
    </div>;
  }
  if (manualRound) return <BillAdjustment order={order} api={api} outletId={data.outlet.id}
    allowDiscount={false} allowRoundOff initialRoundMode="manual" onClose={() => setManualRound(false)}
    onSaved={async next => {
      setUpdatedOrder(next);
      setManualRound(false);
      onNotice("Round-off updated.");
      await onRefresh();
    }}/>;
  if (preview) {
    return <BillPreviewModal order={order} outlet={data.outlet} onPrint={onPrint}
      onClose={() => setPreview(false)} onEdit={canEditBill ? () => setPreview(false) : undefined} />;
  }
  return (
    <Modal
      title={`Order ${order.number}`}
      onClose={() => { if (!saving) onClose(); }}
      footer={
        <>
          {order.fulfillment !== "prepacked" && order.kitchenTickets?.length > 0 && <button
            className="button secondary"
            onClick={() => onPrint("kot", order)}
          >
            <Printer size={16} />
            Print KOT
          </button>}
          {canEditBill && order.paymentStatus === "unpaid" && order.fulfillment !== "prepacked" && (
            <button className="button secondary" disabled={saving} onClick={() => onOpenOrder(order)}>
              <Pencil size={16} /> Edit in POS
            </button>
          )}
          <button
            className="button secondary"
            disabled={saving} onClick={() => setPreview(true)}
          >
            <ReceiptText size={16} />
            Preview bill
          </button>
          {order.status === "open" &&
            ["owner", "manager", "cashier"].includes(data.user.role) &&
            (data.user.role === "owner" ||
              data.user.permissions?.billing?.write) && (
              <button className="button primary" disabled={saving || discountDirty} onClick={() => onPay(order)}>
                Settle bill
                <ArrowUpRight size={16} />
              </button>
            )}
        </>
      }
    >
      <div className="order-detail-meta">
        <span>
          <OrderTypeIcon type={order.orderType} />
          {order.tableName || statusLabel(order.orderType)}
        </span>
        <span>
          <Clock3 size={15} />
          {shortTime(order.createdAt)}
        </span>
        <span className={`pill status-${order.status}`}>
          {statusLabel(order.status)}
        </span>
      </div>
      {order.collectionToken && order.status !== "cancelled" && !order.voided && <section className="counter-collection-note" aria-label="Counter collection">
        <strong>Collection number: {order.collectionToken || order.number}</strong>
        <p>{collectionMessage}</p>
        <div className="counter-order-actions">
          <button className="button secondary" disabled={!printableCollection || saving} onClick={() => onPrint("counter-pack", order)}><Printer size={15} />Print receipt + token</button>
        </div>
      </section>}
      <p className="detail-customer">Taken by: <strong>{order.createdBy?.name || "Not recorded"}</strong>{order.paymentStatus === "paid" && <> · Payment recorded by: <strong>{order.settledBy?.name || "Not recorded"}</strong></>}</p>
      {order.source === "simulation" && (
        <div className="simulation-notice">
          Simulated delivery order · no live delivery platform connected
        </div>
      )}
      {order.customerName && (
        <p className="detail-customer">
          Customer: <strong>{order.customerName}</strong>
        </p>
      )}
      <div className="order-detail-items">
        <BillItemsTable items={order.items} label="Order items" showPreparation actions={canEditLines ? groupActions : undefined} />
      </div>
      {canEditLines && lineEdit && <form className="bill-line-edit" onSubmit={async event => {
        event.preventDefault();
        const saved = await mutate("line-quantity", {itemId: lineEdit.id, quantity: Number(lineEdit.quantity)},
          lineEdit.remove ? "Item removed from the bill." : "Item quantity updated.");
        if (saved) setLineEdit(null);
      }}>
        {lineEdit.remove ? <p>Remove {lineEdit.name} from this bill?</p> : <label className="field">
          Quantity for {lineEdit.name}
          <input type="number" min="1" max="100" required value={lineEdit.quantity} disabled={saving}
            onChange={event => setLineEdit({...lineEdit, quantity: event.target.value})}/>
        </label>}
        <button type="button" className="button secondary" disabled={saving} onClick={() => setLineEdit(null)}>Cancel</button>
        <button type="submit" className="button secondary" disabled={saving}>{lineEdit.remove ? "Remove item" : "Save quantity"}</button>
      </form>}
      {order.notes && (
        <div className="kitchen-note">
          <span>Kitchen note</span>
          <p>{order.notes}</p>
        </div>
      )}
      {canEditBill && <CurrentBillEditor {...{order, data, mutate}} locked={saving}/>}
      {billError && <p className="error-message" role="alert">{billError}</p>}
      <div className="detail-totals">
        {billAmountRows(order).map(([label, amount]) => (
          <div key={label}><span>{label}</span><span>{amount}</span></div>
        ))}
        <div className="detail-total">
          <strong>Grand Total</strong>
          <strong>{money(order.totalPaise)}</strong>
        </div>
      </div>
      {(allowsDiscount || allowsRoundOff) && <CurrentBillEditor {...{order, mutate, allowsDiscount, allowsRoundOff}}
        showAddItems={false} locked={saving} onDiscountDirty={setDiscountDirty}
        onRoundOff={discountDirty ? undefined : () => setManualRound(true)}/>}
      <div className="detail-status-grid">
        <div>
          <span>{order.kitchenTickets?.length ? "Kitchen" : "Service"}</span>
          <strong>{order.collectedAt ? "Collected at counter" : order.fulfillment === "prepacked" ? "Already prepared & packed" : order.kitchenTickets?.length
            ? order.tableId && order.kitchenStatus === "ready" ? "Served" : statusLabel(order.kitchenStatus) : "Ready to serve · no KOT"}</strong>
        </div>
        <div>
          <span>Payment</span>
          <strong>
            {order.paymentStatus === "paid"
              ? `Recorded · ${order.paymentMethod?.toUpperCase()}`
              : "Awaiting payment"}
          </strong>
        </div>
      </div>
      <details className="order-history-details">
        <summary>Bill history and corrections</summary>
        <BillHistoryControls {...{order,data,api,onRefresh,onNotice,onPrint}}/>
      </details>
      {order.status === "open" && (
        <div className="detail-secondary">
          {["owner","manager"].includes(data.user.role) && order.historyPolicy?.allowUnpaidCancellations !== false && (
            <button
              className="text-button danger-text"
              onClick={() => onCancel(order)}
            >
              <XCircle size={15} />
              Cancel order
            </button>
          )}
          {canDeleteOrder(data.user, order) && <button className="text-button danger-text" onClick={() => onDelete(order)}>
            <Trash2 size={15} /> Delete order
          </button>}
        </div>
      )}
    </Modal>
  );
}

const orderServiceDay = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"});

export function OrdersView({
  data,
  api,
  onRefresh,
  onNotice,
  onOpenOrder,
  onPrint,
}) {
  const [filter, setFilter] = useState("open");
  const [range, setRange] = useState(() => presetRange("today"));
  const [preset, setPreset] = useState("today");
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState(null);
  const [payment, setPayment] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [busy, setBusy] = useState(false);
  const cancellationIds = useRef(new Map());
  const detail = data.orders.find(
    (order) => String(order.id) === String(detailId),
  );
  const periodOrders = data.orders.filter(order => {
    const day = orderServiceDay.format(new Date(order.createdAt));
    return day >= range[0] && day <= range[1];
  });
  const openTableBills = periodOrders.filter(isOpenTableBill);
  const orders = periodOrders.filter(order => {
    const matches = `${order.number} ${order.tableName || ""} ${order.customerName || ""}`
      .toLowerCase().includes(search.toLowerCase());
    if (!matches) return false;
    if (filter === "deleted") return Boolean(order.deletedAt);
    if (order.deletedAt) return false;
    switch (filter) {
      case "open": return isOpenTableBill(order);
      case "checkout": return order.status === "open" && !isOpenTableBill(order);
      case "collection": return canPrintCollectionCopies(order) && order.kitchenStatus === "ready" && !order.collectedAt;
      case "paid": return order.paymentStatus === "paid";
      case "all": return true;
      default: return order.status === filter;
    }
  });
  const closeDetail = useCallback(() => setDetailId(null), []);
  const closePayment = useCallback(() => setPayment(null), []);
  const closeCancel = useCallback(() => {
    if (!busy) setCancelTarget(null);
  }, [busy]);
  const canReviewDeleted = data.user.role === 'owner' || data.user.permissions?.order_delete?.read || data.user.permissions?.order_delete?.write;
  function askDelete(order) {
    setDeleteReason('');
    setDetailId(null);
    setCancelTarget({ ...order, remove: true });
  }
  async function cancel() {
    if (busy) return;
    const remove = cancelTarget.remove;
    const reason = deleteReason.trim();
    if (remove && !reason) return;
    setBusy(true);
    const action = remove ? 'delete' : 'cancel';
    const key = JSON.stringify([cancelTarget.id, action, cancelTarget.revision, remove ? reason : '']);
    if (!cancellationIds.current.has(key))
      cancellationIds.current.set(key, requestId());
    try {
      await api(`/api/orders/${cancelTarget.id}/${action}`, {
        method: "POST",
        body: {
          outletId: data.outlet.id,
          commandId: cancellationIds.current.get(key),
          ...(remove ? { revision: cancelTarget.revision, reason } : {}),
        },
      });
      setCancelTarget(null);
      await onRefresh();
      onNotice(remove ? 'Order deleted. Its history is under Deleted.' : 'Order cancelled. The table is available again.');
    } catch (err) {
      onNotice(err.message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="operations-view orders-view">
      <header className="view-heading">
        <div>
          <span className="small-label">The service, at a glance</span>
          <h1>Orders</h1>
          <p>Every table, takeaway and ticket in one place.</p>
        </div>
        <div className="orders-heading-actions">
          <RefreshButton label="Refresh orders" onClick={() => onRefresh()} />
          <RangeControls {...{range,setRange,preset,setPreset}} />
        </div>
      </header>
      <div className="orders-summary">
        <div>
          <span className="summary-icon" aria-hidden="true">
            <ShoppingBag size={20} />
          </span>
          <strong>
            {periodOrders.filter(order => order.status === "open" && !order.deletedAt).length}
          </strong>
          <span className="orders-summary-label">Open orders</span>
        </div>
        {isBusinessSupervisor(data.user) && data.user.permissions?.reports?.read && <>
          <div>
            <span className="summary-icon" aria-hidden="true">
              <CheckCircle2 size={20} />
            </span>
            <strong>{money(periodOrders.filter(order => order.paymentStatus === "paid" && !order.deletedAt && !order.voided).reduce((total,order) => total + order.totalPaise,0))}</strong>
            <span className="orders-summary-label">Paid orders</span>
          </div>
          <div>
            <span className="summary-icon" aria-hidden="true">
              <ReceiptText size={20} />
            </span>
            <strong>{periodOrders.filter(order => !order.deletedAt).length}</strong>
            <span className="orders-summary-label">Total orders</span>
          </div>
        </>}
      </div>
      <div className="orders-panel panel">
        <div className="list-control-bar">
          <AdaptiveActions
            className="segmented-tabs"
            role="group"
            aria-label="Filter orders"
            moreLabel="More order filters"
          >
            {[
              ["open", "Open"],
              ["checkout", "Awaiting payment"],
              ["paid", "Paid"],
              ...(hasPlanFeature(data.user,"counter_service") ? [["collection", "Counter pickup"]] : []),
              ["cancelled", "Cancelled"],
              ["all", "All orders"],
              ...(canReviewDeleted ? [['deleted', 'Deleted']] : []),
            ].map(([value, label]) => (
              <button
                key={value}
                aria-pressed={filter === value}
                className={filter === value ? "active" : ""}
                onClick={() => setFilter(value)}
              >
                {label}
                {value === "open" && (
                  <span>
                    {
                      openTableBills.length
                    }
                  </span>
                )}
              </button>
            ))}
          </AdaptiveActions>
          <div className="compact-search search-control">
            <Search size={16} />
            <input
              aria-label="Search orders"
              placeholder="Search order or table"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table orders-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Type / table</th>
                {filter === "collection" && <th>Items to hand over</th>}
                <th>Service / kitchen</th>
                <th>Payment</th>
                <th>Time</th>
                <th className="numeric">Amount</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>
                    <button
                      className="order-link"
                      onClick={() => setDetailId(order.id)}
                    >
                      {order.number}
                      <ArrowUpRight size={13} />
                    </button>
                    <small>Taken by: {order.createdBy?.name || "Not recorded"}</small>
                    <small>
                      {order.items.reduce(
                        (sum, item) => sum + item.quantity,
                        0,
                      )}{" "}
                      items{order.source === "simulation" ? " · simulated" : ""}
                    </small>
                  </td>
                  <td>
                    <span className="order-type">
                      <OrderTypeIcon type={order.orderType} />
                      {order.tableName || statusLabel(order.orderType)}
                    </span>
                    {order.customerName && <small>{order.customerName}</small>}
                  </td>
                  {filter === "collection" && <td className="pickup-item-list">
                    {order.items.map(item => <div key={item.id}>{item.quantity} × {item.name}<ItemExtraNames item={item}/></div>)}
                  </td>}
                  <td>
                    <span
                      className={`pill status-${order.status === "cancelled" ? "cancelled" : order.kitchenStatus}`}
                    >
                      {order.deletedAt ? 'Deleted' : order.status === "cancelled"
                        ? "Cancelled"
                        : order.collectedAt ? "Collected" : canPrintCollectionCopies(order) && order.kitchenStatus === "ready" ? "Ready for pickup" : order.kitchenTickets?.length ? statusLabel(order.kitchenStatus) : order.collectionToken ? "Pickup order" : "Ready to serve"}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`payment-status ${order.paymentStatus === "paid" ? "is-paid" : ""}`}
                    >
                      <span />
                      {order.paymentStatus === "paid"
                        ? "Paid"
                        : order.status === "cancelled"
                          ? "—"
                          : "Unpaid"}
                    </span>
                  </td>
                  <td className="muted">{shortTime(order.createdAt)}</td>
                  <td className="numeric amount-cell">
                    {money(order.totalPaise)}
                  </td>
                  <td className="orders-row-actions">
                    {filter !== "collection" && canDeleteOrder(data.user, order) && <button className="icon-button danger-text" aria-label={`Delete order ${order.number}`} title="Delete order" onClick={() => askDelete(order)}>
                      <Trash2 size={16} />
                    </button>}
                    <button
                      className="icon-button"
                      aria-label={`View order ${order.number}`}
                      onClick={() => setDetailId(order.id)}
                    >
                      <ArrowUpRight size={18} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!orders.length && (
          <div className="empty-state">
            <ShoppingBag size={33} />
            <h2>
              {search
                ? "No matching orders"
                : filter === "open"
                  ? "A clear counter."
                  : filter === "collection" ? "No orders ready for pickup" : "Nothing here yet."}
            </h2>
            <p>
              {search
                ? "Try another order number or table name."
                : filter === "collection" ? "Paid pickup orders appear here when their items are ready." : "Orders will appear here as service gets going."}
            </p>
          </div>
        )}
      </div>
      {detail && !payment && !cancelTarget && (
        <OrderDetail key={detail.id}
          order={detail}
          data={data}
          onClose={closeDetail}
          onOpenOrder={onOpenOrder}
          onPrint={onPrint}
          onPay={(order) => {
            setPayment(order);
          }}
          api={api} onRefresh={onRefresh} onNotice={onNotice}
          onDelete={askDelete}
          onCancel={(order) => {
            setDetailId(null);
            setCancelTarget(order);
          }}
        />
      )}
      {payment && (
        <PaymentModal
          order={payment}
          outlet={data.outlet}
          api={api}
          outletId={data.outlet.id}
          onClose={closePayment}
          onPrint={onPrint}
          onPaid={async (order) => {
            setPayment(null);
            setDetailId(null);
            await onRefresh();
            onNotice(`${order.number} settled. Payment recorded.`);
          }}
        />
      )}
      {cancelTarget && (
        <Modal
          title={cancelTarget.remove ? 'Delete this order?' : 'Cancel this order?'}
          onClose={closeCancel}
          footer={
            <>
              <button
                className="button secondary"
                disabled={busy}
                onClick={closeCancel}
              >
                Keep order
              </button>
              <button
                className="button danger"
                disabled={busy || (cancelTarget.remove && !deleteReason.trim())}
                onClick={cancel}
              >
                {busy ? <Spinner label={cancelTarget.remove ? 'Deleting…' : 'Cancelling…'} /> : cancelTarget.remove ? 'Delete order' : 'Cancel order'}
              </button>
            </>
          }
        >
          {cancelTarget.remove ? <>
            <p>Order <strong>{cancelTarget.number}</strong> will move to Deleted. Any pending kitchen tickets will be cancelled and its table released.</p>
            <label className="field">Reason for deletion<input autoFocus value={deleteReason} onChange={event => setDeleteReason(event.target.value)} maxLength={500} /></label>
          </> : <p>
            Order <strong>{cancelTarget.number}</strong> will be cancelled and
            its table released.
          </p>}
          <p className="inline-note">
            If preparation has started, tell the kitchen and record any food wastage.
          </p>
        </Modal>
      )}
    </section>
  );
}

const kitchenStages = [
  ["pending", "Incoming", ChefHat],
  ["preparing", "Preparing", Flame],
  ["served", "Completed", CheckCircle2],
  ["cancelled", "Cancelled", XCircle],
];
const kitchenTicketDate = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});

function kitchenStage(ticket) {
  if (ticket.kitchenStatus === "cancelled") return "cancelled";
  if (ticket.kitchenStatus === "ready") return "served";
  return ticket.kitchenStatus === "preparing" ? "preparing" : "pending";
}

export function KitchenView({ data, api, onRefresh, onNotice, onPrint, initialDate }) {
  const [selectedRange, setRange] = useState(() => presetRange("today"));
  const [preset, setPreset] = useState("today");
  const range = preset === "today" ? presetRange("today") : selectedRange;
  const [filter, setFilter] = useState("all");
  const kitchenAlerts = React.useMemo(() => data.notifications?.filter(item => item.kind === "kitchen") || [], [data.notifications]);
  const arrivals = useRef(null);
  React.useEffect(() => {
    if (!initialDate) return;
    setRange([initialDate,initialDate]);
    setPreset(initialDate === presetRange("today")[0] ? "today" : "custom");
    setFilter("all");
  }, [initialDate]);
  React.useEffect(() => {
    const active = new Set(kitchenAlerts.map(item => item.id));
    if (arrivals.current?.outletId === data.outlet.id) {
      const incoming = kitchenAlerts.filter(item => !arrivals.current.ids.has(item.id));
      if (incoming.length === 1) onNotice("New kitchen ticket · " + incoming[0].message);
      if (incoming.length > 1) onNotice(incoming.length + " new kitchen tickets");
    }
    arrivals.current = {outletId:data.outlet.id,ids:active};
  }, [kitchenAlerts, data.outlet.id, onNotice]);
  const query = new URLSearchParams({ outletId: data.outlet.id, from: range[0], to: range[1] });
  const remote = useWorkspace(api, "/api/kitchen/tickets?" + query);
  const [busyId, setBusyId] = useState("");
  const [now, setNow] = useState(Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const canWriteKitchen =
    data.user.role === "owner" ||
    (data.user.permissions ? !!data.user.permissions.kitchen?.write : true);
  const actionIds = useRef(new Map());
  const grouped = Object.fromEntries(kitchenStages.map(([status]) => [status, []]));
  for (const ticket of remote.value?.tickets ?? []) {
    grouped[kitchenStage(ticket)]?.push(ticket);
  }
  const columns = filter === "all"
    ? kitchenStages.filter(([status]) => status !== "cancelled")
    : kitchenStages.filter(([status]) => status === filter);
  async function advanceTicket(order, stage) {
    if (busyId) return;
    setBusyId(order.id);
    const starting = stage === "pending";
    const key = `${order.id}:${stage}`;
    if (!actionIds.current.has(key)) actionIds.current.set(key, requestId());
    try {
      await api(`/api/kitchen/${order.id}`, {
        method: "POST",
        body: {
          outletId: data.outlet.id,
          commandId: actionIds.current.get(key),
          ...(starting ? {status: "preparing"} : {status: "ready", complete: true}),
        },
      });
      actionIds.current.delete(key);
      if (filter === stage) setFilter(starting ? "preparing" : "served");
      remote.refresh();
      await onRefresh();
      const number = order.orderType === "takeaway" ? order.orderNumber || order.number : order.number;
      const description = starting ? "preparing" : order.orderType === "takeaway" ? "packed for pickup" : "served";
      onNotice(`${number} · ${description}.`);
    } catch (err) {
      onNotice(err.message, "error");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="operations-view kitchen-view">
      <header className="view-heading">
        <div>
          <h1>Kitchen display</h1>
          <p>Start preparing incoming tickets. Mark them served or packed when finished.</p>
          <p className="kitchen-active-notices" role="status">
            {kitchenAlerts.length > 0 && (
              <span>{kitchenAlerts.length} {kitchenAlerts.length === 1 ? "ticket" : "tickets"} awaiting completion</span>
            )}
          </p>
        </div>
        <div className="kitchen-range-actions">
          <RefreshButton label="Refresh tickets" onClick={remote.refresh} />
          <RangeControls range={range} setRange={setRange} preset={preset} setPreset={setPreset} />
        </div>
      </header>
      <div className="kitchen-stat-filters" role="group" aria-label="Filter kitchen tickets by status">
        {kitchenStages.map(([status, label, Icon]) => (
          <button className="kitchen-stat-filter" type="button" key={status} aria-pressed={filter === status}
            onClick={() => setFilter(filter === status ? "all" : status)}>
            <Icon size={18} aria-hidden="true" />
            <strong>{remote.value ? grouped[status].length : "—"}</strong>
            <span>{label}</span>
          </button>
        ))}
      </div>
      {filter !== "all" && (
        <button className="button secondary kitchen-board-reset" type="button" onClick={() => setFilter("all")}>
          Show kitchen board
        </button>
      )}
      <WorkspaceState remote={remote} />
      {remote.value && <div className={`kitchen-board kitchen-board-v02 kitchen-board-service ${filter !== "all" ? "kitchen-board-filtered" : ""}`}>
        {columns.map(([status, label, Icon]) => {
          const orders = grouped[status];
          return (
            <section className={`kitchen-column column-${status}`} key={status}>
              <header className="kitchen-column-heading">
                <span>
                  <Icon size={17} />
                  {label}
                </span>
                <b>{orders.length}</b>
              </header>
              <div className="kitchen-column-body">
                {orders.length ? (
                  orders.map((order) => {
                    const stage = kitchenStage(order);
                    const starting = stage === "pending";
                    const active = starting || stage === "preparing";
                    const late = active && (now - new Date(order.startedAt || order.createdAt).getTime()) / 60000 >= (order.targetMinutes || 15);
                    return (
                    <article
                      className={`kitchen-ticket ${late ? "is-late" : ""} ${stage === "served" ? "is-served" : ""}`}
                      key={order.id}
                    >
                      <div className="kitchen-ticket-header">
                        <div>
                          <strong>{order.orderType === "takeaway" ? order.orderNumber || order.number : order.number}</strong>
                          <span>
                            <Clock3 size={12} />
                            <time dateTime={order.createdAt}>{kitchenTicketDate.format(new Date(order.createdAt))}</time>
                          </span>
                        </div>
                        <span className="ticket-table">
                          {order.tableName || statusLabel(order.orderType)}
                        </span>
                      </div>
                      {order.customerName && <p className="inline-note">Group: {order.customerName}</p>}
                      {order.source === "simulation" && (
                        <div className="ticket-simulated">
                          Simulated delivery
                        </div>
                      )}
                      {stage !== "cancelled" && <div className="ticket-prep-target">
                        <span
                          className={`ticket-elapsed ${late ? "late" : ""}`}
                        >
                          <Clock3 size={11} />
                          {Math.max(
                            0,
                            Math.floor(
                              ((order.servedAt
                                ? new Date(order.servedAt).getTime()
                                : order.readyAt
                                  ? new Date(order.readyAt).getTime()
                                  : now) -
                                new Date(
                                  order.startedAt || order.createdAt,
                                ).getTime()) /
                                60000,
                            ),
                          )}{" "}
                          min elapsed
                        </span>
                        <span>Target {order.targetMinutes || 15} min</span>
                      </div>}
                      <div className="ticket-items">
                        {order.items.map((item) => (
                          <div key={item.id}>
                            <b aria-label={`Quantity: ${item.quantity}`}>{item.quantity}×</b>
                            <span>
                              {item.name}
                              <ItemExtraNames item={item}/>
                              {(order.orderType === "takeaway" || item.takeawayAddon) && <small>{item.preparationMode === "packing" ? "Pack only" : "Cook & pack"}</small>}
                              {item.preparationMode === "plating" && <small>Plate &amp; serve</small>}
                              {item.description && <small className="ticket-item-description">{item.description}</small>}
                              {item.notes && <small>Note: {item.notes}</small>}
                            </span>
                          </div>
                        ))}
                      </div>
                      {order.notes && (
                        <div className="kitchen-note">
                          <span>Note</span>
                          <p>{order.notes}</p>
                        </div>
                      )}
                      <footer className="kitchen-ticket-footer">
                        {stage !== "cancelled" && <button
                          className="icon-button"
                          aria-label={`Print kitchen ticket ${order.number}`}
                          onClick={() => onPrint("kot", order)}
                        >
                          <Printer size={16} />
                        </button>}
                        {active ? (
                          <button className={`button ${starting ? "secondary" : "success"} kitchen-advance`} disabled={!!busyId || !canWriteKitchen}
                            onClick={() => advanceTicket(order, stage)}>
                            {busyId === order.id ? <Spinner label="Updating…" /> :
                              starting ? <><Flame size={16} />Start preparing</> :
                                <><Check size={16} />{order.orderType === "takeaway" ? "Mark packed" : "Serve"}</>}
                          </button>
                        ) : stage === "served" ? (
                          <span className="ticket-ready-status">
                            <CheckCircle2 size={15} /> {order.orderType === "takeaway" ? "Packed" : "Served"} {shortTime(order.servedAt || order.readyAt)}
                          </span>
                        ) : (
                          <span className="ticket-cancelled-status"><XCircle size={15} /> Cancelled</span>
                        )}
                      </footer>
                    </article>
                    );
                  })
                ) : (
                  <div className="kitchen-empty">
                    <Icon size={26} strokeWidth={1.3} />
                    <span>No matching tickets for these dates</span>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>}
    </section>
  );
}
