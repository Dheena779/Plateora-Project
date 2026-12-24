import AdaptiveActions from "./AdaptiveActions.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  Plus,
  Minus,
  Trash2,
  ChevronDown,
  Users,
  ShoppingBag,
  Utensils,
  Coffee,
  Soup,
  Wheat,
  Cookie,
  Flame,
  Leaf,
  ArrowRight,
  ChefHat,
  Printer,
  ReceiptText,
  X,
  Clock3,
  CircleCheck,
  Save,
  AlertCircle,
} from "lucide-react";
import {
  Modal,
  BillPreviewModal,
  PaymentModal,
  isOpenTableBill,
  canAdjustTableBill,
  isPosCheckout,
  money,
  billAmountRows,
  groupBillItems,
  ItemExtraNames,
  dineInBeforeTakeaway,
  requestId,
  sameId,
  shortTime,
  Spinner,
  statusLabel,
} from "./ui.jsx";
import {allocateBillDiscount, offerPerUnit} from "../server/menu-offers.mjs";
import { splitTax } from "../server/gst-amounts.mjs";
import { extrasKey, extrasTotal } from "../server/menu-extras.mjs";
import MenuExtraChoices from "./MenuExtraChoices.jsx";
import {usesCounterPickup} from "../server/service-templates.mjs";
import {hasPlanFeature} from "../server/plan-features.mjs";
import DiscountModal from "./BillAdjustment.jsx";
import CurrentBillEditor from "./CurrentBillEditor.jsx";
import MenuFilterManager from "./MenuFilterManager.jsx";
import { menuFilterKey } from "../server/menu-filters.mjs";
import SharedTableBills from './SharedTableBills.jsx';
import {preparationFor} from '../server/preparation.mjs';


const emptyDraft = () => ({
  items: [],
  orderType: "dine-in",
  tableId: "",
  newTableBill:false,
  dineInCounter:false,
  applyDiscount: false,
  discountType: "percent",
  discountValue: "",
  roundMode: null,
  customerName: "",
  notes: "",
  commandId: requestId(),
  pending: null,
});
function readDraft(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    if (value && Array.isArray(value.items))
      return { ...emptyDraft(), ...value };
  } catch {}
  return emptyDraft();
}
function categoryStyle(category = "") {
  const value = category.toLowerCase();
  if (/beverage|drink|coffee/.test(value))
    return { Icon: Coffee, color: "coffee", word: "Freshly brewed" };
  if (/bread/.test(value))
    return { Icon: Wheat, color: "bread", word: "From the oven" };
  if (/dessert|sweet/.test(value))
    return { Icon: Cookie, color: "sweet", word: "A sweet finish" };
  if (/starter|snack/.test(value))
    return { Icon: Flame, color: "starter", word: "To get started" };
  if (/main|rice/.test(value))
    return { Icon: Soup, color: "main", word: "Made with care" };
  return { Icon: Utensils, color: "main", word: "From our kitchen" };
}

export default function Pos({
  data,
  api,
  onRefresh,
  onNotice,
  activeOrderId,
  onOpenOrder,
  onClearOrder,
  onPrint,
  onViewTables,
}) {
  const draftKey = `plateora-draft:${data.user.id}:${data.outlet.id}:${activeOrderId || "new"}`;
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState(null);
  const [managingFilters, setManagingFilters] = useState(false);
  const [tablePicker, setTablePicker] = useState(false);
  const [billTable,setBillTable]=useState(null);
  const closeBillTable=useCallback(()=>setBillTable(null),[]);
  const canSettle = ["owner", "manager", "cashier"].includes(data.user.role) &&
    (data.user.role === "owner" || !!data.user.permissions?.billing?.write);
  const [payment, setPayment] = useState(() => {
    const order = data.orders.find(candidate => sameId(candidate.id, activeOrderId));
    return canSettle && isPosCheckout(order) ? order : null;
  });
  const [billPreview, setBillPreview] = useState(false);
  const [discount, setDiscount] = useState(false);
  const [discountDirty, setDiscountDirty] = useState(false);
  const [adjustedBill, setAdjustedBill] = useState(null);
  const adjustmentAttempt = useRef(null);
  const [extraDishId, setExtraDishId] = useState(null);
  const [selectedExtraIds, setSelectedExtraIds] = useState([]);
  const [packing, setPacking] = useState(null);
  const [packingQuantity, setPackingQuantity] = useState("1");
  const [packingError, setPackingError] = useState("");
  const packingAttempt = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const searchRef = useRef(null);
  const savedOrder =
    data.orders.find(
      (order) => sameId(order.id, activeOrderId) && order.status === "open",
    ) || null;
  const activeOrder = savedOrder && adjustedBill?.id === savedOrder.id && adjustedBill.revision > savedOrder.revision
    ? adjustedBill : savedOrder;
  const closedSelection = Boolean(activeOrderId && !activeOrder);
  const detached = useRef(false);
  useEffect(() => {
    if (!closedSelection || draft.pending || payment || busy) return;
    if (!draft.items.length) {
      onClearOrder();
    } else if (!detached.current) {
      detached.current = true;
      setDraft(previous => ({...previous, tableId: "", newTableBill: false}));
    }
  }, [closedSelection, draft.pending, draft.items.length, payment, busy, onClearOrder]);
  const effectiveChannel =
    activeOrder?.channel || activeOrder?.orderType || draft.orderType;
  const itemPrice = (item) =>
    Number(activeOrder && !activeOrder.standardPricing ? item.channelPrices?.[effectiveChannel] ?? item.pricePaise : item.pricePaise);
  const extraDish = data.menu.find(item => sameId(item.id, extraDishId));
  const chosenExtras = (extraDish?.extras || []).filter(extra => selectedExtraIds.includes(extra.id));
  const selectedTable = data.tables.find((table) =>
    sameId(table.id, draft.tableId),
  );

  const visibleMenu = data.menu.filter(item =>
    (!item.publishAt || new Date(item.publishAt) <= new Date()) &&
    (!item.archiveAt || new Date(item.archiveAt) > new Date()));
  const managedCategories = (data.outlet.menuFilters?.groups || []).map(group => ({ ...group, custom: true }));
  const legacyCategories = new Map(data.menu.map(item => [menuFilterKey(item.category), item.category]));
  for (const group of managedCategories) legacyCategories.delete(menuFilterKey(group.label));
  legacyCategories.delete("all items");
  const categories = [
    { id: null, label: "All items" },
    ...Array.from(legacyCategories, ([key, label]) => ({ id: "legacy:" + key, label })),
    ...managedCategories,
  ];
  const activeCategory = categories.find(category => category.id === categoryId) || categories[0];
  const offerOnly = categoryId === "special-offers";
  const matchesCategory = item => !activeCategory.id ||
    menuFilterKey(item.category) === menuFilterKey(activeCategory.label) ||
    (activeCategory.custom && Object.hasOwn(item.customFilters || {}, activeCategory.id));
  const canManageFilters = data.user.role === "owner" || data.user.permissions?.menu?.write;
  const items = visibleMenu.filter(
    (item) =>
      (offerOnly ? offerPerUnit(item.offer, itemPrice(item), new Date().toISOString()) > 0 : matchesCategory(item)) &&
      ((item.code || "") + " " + item.name + " " + (item.description || ""))
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const draftSubtotal = draft.items.reduce(
    (sum, item) => sum + item.pricePaise * item.quantity,
    0,
  );
  const subtotal = (activeOrder?.subtotalPaise || 0) + draftSubtotal;
  const taxConfig = activeOrder?.taxConfig || data.outlet.taxConfig || {enabled: true, priceMode: "exclusive", rateSource: "outlet", cgstBps: 250, sgstBps: 250};
  const inclusive = taxConfig.enabled && (activeOrder?.taxMode || taxConfig.priceMode) === "inclusive";
  const serviceWorkflow = data.outlet.serviceWorkflow || "both";
  const counterOnly = Boolean(data.user.planAccess?.workspace) && usesCounterPickup(serviceWorkflow);
  const showTableTools = !counterOnly && hasPlanFeature(data.user, "tables");
  const canUseCounter = hasPlanFeature(data.user, "counter_service");
  const dineInCounter = canUseCounter && (usesCounterPickup(serviceWorkflow) ||
    serviceWorkflow === "both" && (draft.dineInCounter || !showTableTools));
  const canDineIn = showTableTools || (canUseCounter && serviceWorkflow !== "kitchen");
  const orderType = activeOrder?.orderType || draft.orderType;
  const needsOrderType = !activeOrder && !draft.pending && (orderType === "delivery" || orderType === "dine-in" && !canDineIn);
  const pickupOrder = orderType === "takeaway" || (orderType === "dine-in" &&
    (activeOrder ? Boolean(activeOrder.collectionToken) : dineInCounter));
  const tableServiceDraft=orderType==="dine-in"&&!pickupOrder&&(!activeOrder||Boolean(activeOrder.tableId));
  const payNow = activeOrder ? isPosCheckout(activeOrder) : pickupOrder || orderType === "delivery";
  const discountWrite = hasPlanFeature(data.user, "discounts") && (data.user.role === "owner" || !!data.user.permissions?.discounts?.write);
  const manualDiscount = discountWrite && data.outlet.manualDiscountEnabled !== false;
  const manualRound = discountWrite && data.outlet.manualRoundOffEnabled !== false;
  const defaultPackagingRate = activeOrder?.packagingDefaultPaise ?? data.outlet.takeawayPackagingFeePerItemPaise ?? 1000;
  const useMenuPackaging = !activeOrder && ["takeaway", "delivery"].includes(draft.orderType) &&
    data.outlet.takeawayPackagingEnabled !== false;
  const packingRates = activeOrder?.packagingUsesMenu || useMenuPackaging;
  const deliveryFee = activeOrder?.deliveryFeePaise ?? (draft.orderType === "delivery" ? data.outlet.deliveryFeePaise || 0 : 0);
  const now = new Date().toISOString();
  const activeOffers = visibleMenu.filter(item => offerPerUnit(item.offer, itemPrice(item), now) > 0);
  const previewLines = [
    ...(activeOrder?.items || []),
    ...draft.items.map(item => {
      const menuItem = data.menu.find(entry => sameId(entry.id, item.menuItemId));
      return {
        ...item,
        offerUnitPaise: offerPerUnit(menuItem?.offer, item.pricePaise - extrasTotal(item.extras), now),
        packagingRatePaise: tableServiceDraft&&item.takeawayAddon
          ? (data.outlet.takeawayPackagingEnabled ? menuItem?.takeawayPackagingFeePaise ?? data.outlet.takeawayPackagingFeePerItemPaise ?? 1000 : 0)
          : packingRates
          ? menuItem?.takeawayPackagingFeePaise ?? defaultPackagingRate
          : activeOrder?.packagingFeePerItemPaise || 0,
      };
    }),
  ];
  const packagingFee = previewLines.reduce((sum, item) => sum + item.quantity * (item.packagingRatePaise || 0), 0);
  const draftDiscountValue = draft.discountType === "fixed" ? Math.round(Number(draft.discountValue) * 100) : Number(draft.discountValue);
  const draftDiscountActive = !activeOrder && payNow && manualDiscount && draft.applyDiscount;
  const requestedDiscount = draftDiscountActive && Number.isFinite(draftDiscountValue) ? Math.max(0, draftDiscountValue) : 0;
  const allocation = allocateBillDiscount(previewLines.map(item => ({
    gross: item.pricePaise * item.quantity, offerPaise: (item.offerUnitPaise || 0) * item.quantity,
  })), activeOrder?.discountType ?? draft.discountType, activeOrder?.discountValue ?? requestedDiscount);
  const discountAmount = activeOrder && !draft.items.length ? activeOrder.discountPaise : allocation.discount + allocation.offers;
  const discountInvalid = draftDiscountActive && (draftDiscountValue < 0 || !Number.isFinite(draftDiscountValue) ||
    (draft.discountType === "percent" && draftDiscountValue > 100) || allocation.requested > allocation.discount);
  const taxMode = inclusive ? "inclusive" : "exclusive";
  const delivery = splitTax(deliveryFee, 0, taxConfig.enabled ? taxConfig.cgstBps : 0,
    taxConfig.enabled ? taxConfig.sgstBps : 0, taxMode);
  const estimatedParts = previewLines.reduce((parts, item, index) => {
    const saved = Boolean(item.id);
    const savedRates = saved && !(activeOrder?.unallocatedTaxPaise > 0);
    const itemRate = Number(item.taxBps ?? 500);
    const cgstBps = savedRates && item.cgstBps != null ? item.cgstBps : !taxConfig.enabled ? 0 : taxConfig.rateSource === "outlet" ? taxConfig.cgstBps : Math.floor(itemRate / 2);
    const sgstBps = savedRates && item.sgstBps != null ? item.sgstBps : !taxConfig.enabled ? 0 : taxConfig.rateSource === "outlet" ? taxConfig.sgstBps : itemRate - cgstBps;
    const gross = item.pricePaise * item.quantity;
    const packaging = (item.packagingRatePaise || 0) * item.quantity;
    const discount = allocation.shares[index];
    const billed = splitTax(gross + packaging, discount, cgstBps, sgstBps, taxMode);
    const base = splitTax(gross, 0, cgstBps, sgstBps, taxMode).taxablePaise;
    const packed = inclusive && packaging
      ? billed.taxablePaise - splitTax(gross, discount, cgstBps, sgstBps, taxMode).taxablePaise
      : packaging;
    return {
      tax: parts.tax + billed.taxPaise,
      cgst: parts.cgst + billed.cgstPaise,
      sgst: parts.sgst + billed.sgstPaise,
      base: parts.base + base,
      packaging: parts.packaging + packed,
    };
  }, {tax: delivery.taxPaise, cgst: delivery.cgstPaise, sgst: delivery.sgstPaise, base: 0, packaging: 0});
  const savedTotals = activeOrder && !draft.items.length;
  const tax = savedTotals ? activeOrder.taxPaise : estimatedParts.tax;
  const cgst = savedTotals ? activeOrder.cgstPaise : estimatedParts.cgst;
  const sgst = savedTotals ? activeOrder.sgstPaise : estimatedParts.sgst;
  const taxablePaise = savedTotals
    ? activeOrder.taxablePaise
    : subtotal + packagingFee + deliveryFee - discountAmount - (inclusive ? tax : 0);
  const unrounded = subtotal + packagingFee + deliveryFee + (inclusive ? 0 : tax) - discountAmount;
  const roundOffMode = activeOrder?.roundOffMode ?? ((payNow && manualRound && draft.roundMode) || (data.outlet.automaticRoundOff ? "nearest" : "none"));
  const roundOff =
    roundOffMode === "nearest"
      ? Math.round(unrounded / 100) * 100 - unrounded
      : !draft.items.length
        ? activeOrder?.roundOffPaise || 0
        : 0;
  const total =
    activeOrder && !draft.items.length
      ? activeOrder.totalPaise
      : unrounded + roundOff - (activeOrder?.loyaltyPoints || 0) * 100;
  const menuById=new Map(data.menu.map(item=>[String(item.id),item]));
  const canAddPortion=(id,count)=>{
    const item=menuById.get(String(id));
    return Boolean(item?.available&&(item.availablePortions==null||count<item.availablePortions));
  };
  const draftCount=(items,id)=>items.reduce((sum,line)=>sameId(line.menuItemId,id)?sum+line.quantity:sum,0);
  const matchingDraftLine = (item, line) => sameId(item.menuItemId, line.menuItemId) &&
    Boolean(item.takeawayAddon) === Boolean(line.takeawayAddon) && extrasKey(item.extras) === extrasKey(line.extras);
  const unavailableDraft=draft.items.find(line=>!canAddPortion(line.menuItemId,draftCount(draft.items,line.menuItemId)-1));
  const count = draft.items.reduce((sum, item) => sum + item.quantity, 0);
  const billingWrite =
    data.user.role === "owner" ||
    (data.user.permissions
      ? !!data.user.permissions.billing?.write
      : data.user.role === "cashier");
  const preparedOrder = activeOrder?.fulfillment === 'prepacked';
  const draftNeedsKitchen = !counterOnly && ((orderType === "dine-in" && !pickupOrder) ||
    draft.items.some(item => preparationFor(item.preparationMode, orderType) === "kitchen"));
  const locked = busy || !!draft.pending || !billingWrite || preparedOrder;
  const canPackSaved = !locked && isOpenTableBill(activeOrder) && activeOrder.source === "pos" &&
    activeOrder.paymentStatus === "unpaid" && activeOrder.historyPolicy?.allowUnpaidEdits !== false;
  const showTableAdjustments = billingWrite && canAdjustTableBill(activeOrder);
  useEffect(() => {
    if (!showTableAdjustments || !manualDiscount) setDiscountDirty(false);
  }, [showTableAdjustments, manualDiscount]);
  const availableTables = data.tables.filter(
    (table) => table.status === "available",
  ).length;

  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [draftKey, draft]);
  useEffect(() => {
    const handler = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const closeTablePicker = useCallback(() => setTablePicker(false), []);
  const closePayment = useCallback(() => setPayment(null), []);
  const closeDiscount = useCallback(() => setDiscount(false), []);

  function update(patch) {
    if (!locked) {
      setDraft((previous) => ({
        ...previous,
        ...patch,
        ...(patch.orderType && !activeOrder
          ? {
              items: previous.items.map((line) => {
                const item = data.menu.find((row) =>
                  sameId(row.id, line.menuItemId),
                );
                return item
                  ? {
                      ...line,
                      pricePaise: Number(item.pricePaise) + extrasTotal(line.extras),
                    }
                  : line;
              }),
            }
          : {}),
      }));
      setError("");
    }
  }
  function resetDraft(value = emptyDraft()) {
    try {
      localStorage.setItem(draftKey, JSON.stringify(value));
    } catch {
      setStorageError(true);
    }
    setDraft(value);
  }
  function selectDish(item) {
    if (item.extras?.length) {
      setExtraDishId(item.id);
      setSelectedExtraIds([]);
    } else {
      add(item);
    }
  }

  function add(item, extras = []) {
    if (locked || !item.available) return;
    setError("");
    setDraft((previous) => {
      const found = previous.items.find((line) =>
        matchingDraftLine(line, { menuItemId: item.id, extras }),
      );
      if(!canAddPortion(item.id,draftCount(previous.items,item.id))||draftCount(previous.items,item.id)>=99)return previous;
      return {
        ...previous,
        items: found
          ? previous.items.map((line) =>
              line===found
                ? { ...line, quantity: Math.min(99, line.quantity + 1) }
                : line,
            )
          : [
              ...previous.items,
              {
                menuItemId: item.id,
                name: item.name,
                pricePaise: itemPrice(item) + extrasTotal(extras),
                extras,
                taxBps: item.taxBps ?? 500,
                preparationMode: item.preparationMode || "kitchen",
                quantity: 1,
                notes: "",
              },
            ],
      };
    });
  }
  function quantity(line,difference) {
    if(locked)return;
    setDraft(previous=>{
      const total=draftCount(previous.items,line.menuItemId);
      if(difference>0&&(total>=99||!canAddPortion(line.menuItemId,total)))return previous;
      return {...previous,items:previous.items.map(item=>matchingDraftLine(item,line)
        ? {...item,quantity:item.quantity+difference}:item).filter(item=>item.quantity>0)};
    });
  }
  function choosePacking(item, saved = false) {
    setPacking({item, saved, orderId:activeOrder?.id, revision:activeOrder?.revision});
    setPackingQuantity("1");
    setPackingError("");
  }

  async function submitPacking(event) {
    event.preventDefault();
    if (locked || !packing) return;
    const {item, saved, orderId, revision} = packing;
    const amount = Number(packingQuantity);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > item.quantity) return;
    if (!saved) {
      if (!tableServiceDraft) return;
      setDraft(previous => {
        const source = previous.items.find(line => matchingDraftLine(line, item));
        if (!source || amount > source.quantity) return previous;
        const target = {...source, takeawayAddon:!source.takeawayAddon, quantity:amount};
        const existing = previous.items.find(line => matchingDraftLine(line, target));
        const items = previous.items.flatMap(line => {
          if (line === existing) return [{...line, quantity:line.quantity + amount}];
          if (line !== source) return [line];
          const remaining = amount < source.quantity ? [{...source, quantity:source.quantity - amount}] : [];
          return existing ? remaining : [...remaining, target];
        });
        return {...previous, items};
      });
      setPacking(null);
      return;
    }
    if (!canPackSaved || activeOrder.id !== orderId || activeOrder.revision !== revision) {
      setPackingError("This bill changed. Close and reopen the quantity picker.");
      return;
    }
    let remaining = amount;
    const lines = [];
    for (const line of item.lines) {
      if (!remaining) break;
      const quantity = Math.min(remaining, line.quantity);
      lines.push({itemId:line.id, quantity});
      remaining -= quantity;
    }
    const key = JSON.stringify([orderId, revision, lines]);
    if (packingAttempt.current?.key !== key) {
      packingAttempt.current = {key, body:{lines, revision, outletId:data.outlet.id, commandId:requestId()}};
    }
    setBusy(true);
    setPackingError("");
    try {
      const {order} = await api("/api/orders/" + orderId + "/pack-items", {method:"POST", body:packingAttempt.current.body});
      packingAttempt.current = null;
      setAdjustedBill(order);
      setPacking(null);
      onNotice("Takeaway quantities updated.");
      await onRefresh();
    } catch (error) {
      if (error.status && error.status < 500) packingAttempt.current = null;
      setPackingError(error.message);
      if (error.status === 409) await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  function newOrder() {
    if (locked) return;
    if (
      draft.items.length &&
      !window.confirm("Start a new order and clear the current unsent items?")
    )
      return;
    const fresh=emptyDraft();if(activeOrderId){try{const newKey=`plateora-draft:${data.user.id}:${data.outlet.id}:new`;if(readDraft(newKey).pending){setError('The new-order draft has an unconfirmed save. Resolve it before replacing it.');return;}localStorage.setItem(newKey,JSON.stringify(fresh));}catch{setStorageError(true);return;}}
    resetDraft(fresh);
    setError("");
    onClearOrder();
  }
  function chooseTable(table) {
    if (locked) return;
    if(table.state==='maintenance')return;
    const bills=data.orders.filter(order=>sameId(order.tableId,table.id)&&order.status==='open');
    if(bills.length){setTablePicker(false);setBillTable(table);return;}
    const order = data.orders.find(
      (value) => sameId(value.id, table.orderId) && value.status === "open",
    );
    if (order) {
      if (
        draft.items.length &&
        !sameId(activeOrder?.id, order.id) &&
        !window.confirm("Open this table and clear the current unsent items?")
      )
        return;
      resetDraft({ ...emptyDraft(), tableId: table.id });
      onOpenOrder(order);
    } else {
      if (
        activeOrder &&
        draft.items.length &&
        !window.confirm("Switch tables and clear the current unsent items?")
      )
        return;
      if (activeOrder) resetDraft({ ...emptyDraft(), tableId: table.id });
      else update({ tableId: table.id, orderType: "dine-in" });
      onClearOrder();
    }
    setTablePicker(false);
  }
  function openTableBill(order){if(locked)return;if(!sameId(activeOrder?.id,order.id)){if(draft.items.length&&!window.confirm('Open this bill and clear the current unsent items?'))return;resetDraft(emptyDraft());onOpenOrder(order);}setBillTable(null);setTablePicker(false);}
  function startTableBill(table){
    if(locked)return;
    if(activeOrder&&draft.items.length&&!window.confirm('Move the current unsent items to a new separate bill? Saved items will stay on the existing bill.'))return;
    const next={...emptyDraft(),items:draft.items,tableId:table.id,orderType:'dine-in',newTableBill:true,customerName:activeOrder?'':draft.customerName,notes:draft.notes};
    if(activeOrderId){try{const key=`plateora-draft:${data.user.id}:${data.outlet.id}:new`,previous=readDraft(key);if(previous.pending){setError('Resolve the unconfirmed new-order draft before starting another bill.');return;}if(previous.items.length&&!window.confirm('Replace the other unsent new-order draft with this separate bill?'))return;localStorage.setItem(key,JSON.stringify(next));}catch{setStorageError(true);return;}resetDraft(emptyDraft());onClearOrder();}else resetDraft(next);
    setError('');setBillTable(null);setTablePicker(false);
  }
  async function save() {
    if(unavailableDraft&&!draft.pending)return;
    if (busy || needsOrderType) return;
    if (!draft.pending && !draft.items.length) return;
    if (!draft.pending && discountInvalid) {
      setError("Enter a discount within the value of items without an offer.");
      return;
    }
    if (
      !draft.pending &&
      !activeOrder &&
      draft.orderType === "dine-in" &&
      !draft.tableId && !dineInCounter
    ) {
      setTablePicker(true);
      return;
    }
    const pending = draft.pending || {
      path: activeOrder ? `/api/orders/${activeOrder.id}/items` : "/api/orders",
      body: {
        outletId: data.outlet.id,
        commandId: draft.commandId,
        ...(activeOrder
          ? { revision: activeOrder.revision }
          : {
              orderType: draft.orderType,
              ...(draft.orderType === "dine-in" ? {fulfillment: dineInCounter ? "counter" : "kitchen"} : {}),
              standardPricing: true,
              ...(payNow ? {payBeforePreparation: true} : {}),
              ...(useMenuPackaging ? {packagingUsesMenu: true} : {}),
              ...(draftDiscountActive && requestedDiscount ? {billDiscount: {type:draft.discountType,value:requestedDiscount}} : {}),
              ...(payNow && manualRound && draft.roundMode ? {roundMode:draft.roundMode} : {}),
              tableId: draft.orderType === "dine-in" && !dineInCounter ? draft.tableId || null : null,
              ...(draft.orderType==='dine-in'?{newTableBill:!!draft.newTableBill}:{}),
              customerName: draft.customerName.trim(),
              notes: draft.notes.trim(),
            }),
        items: draft.items.map(({ menuItemId, quantity, notes, takeawayAddon, extras }) => ({
          menuItemId,
          quantity,
          notes,
          ...(tableServiceDraft&&takeawayAddon&&{takeawayAddon:true}),
          ...(extras?.length > 0 && { extraIds: extras.map(extra => extra.id), expectedExtrasPaise: extrasTotal(extras) }),
        })),
      },
    };
    setBusy(true);
    setError("");
    setDraft((previous) => ({ ...previous, pending }));
    try {
      const { order } = await api(pending.path, {
        method: "POST",
        body: pending.body,
      });
      resetDraft({
        ...emptyDraft(),
        tableId: order.tableId || "",
        orderType: order.orderType,
      });
      await onRefresh();
      onOpenOrder(order);
      if (isPosCheckout(order)) {
        if (canSettle && sameId(activeOrderId, order.id)) setPayment(order);
        if (!canSettle) onNotice(`Order ${order.number} is waiting for the cashier to take payment.`);
      } else {
        onNotice(order.kitchenTickets?.length ? `Order ${order.number} sent to the kitchen.` : `Order ${order.number} saved.`);
      }
    } catch (err) {
      const uncertain = !err.status || err.status >= 500;
      if (!uncertain) setDraft((previous) => ({ ...previous, pending: null }));
      setError(
        uncertain
          ? `${err.message} Retry the saved request to confirm its result without creating a duplicate order.`
          : err.message,
      );
      if (err.status === 409) onRefresh();
    } finally {
      setBusy(false);
    }
  }
  async function paid(order) {
    setPayment(null);
    resetDraft();
    onClearOrder();
    await onRefresh();
    onNotice(`${order.number} settled. Payment recorded.`);
  }

  async function adjustTableBill(action, values, message) {
    if (locked || !canAdjustTableBill(activeOrder) || draft.items.length) return false;
    setBusy(true);
    setError("");
    const key = JSON.stringify([action, activeOrder.revision, values]);
    if (adjustmentAttempt.current?.key !== key) {
      adjustmentAttempt.current = {key, body:{...values, outletId:data.outlet.id, revision:activeOrder.revision, commandId:requestId()}};
    }
    try {
      const {order} = await api(`/api/orders/${activeOrder.id}/${action}`, {method:"POST", body:adjustmentAttempt.current.body});
      adjustmentAttempt.current = null;
      setAdjustedBill(order);
      onNotice(message);
      await onRefresh();
      return true;
    } catch (err) {
      if (err.status && err.status < 500) adjustmentAttempt.current = null;
      setError(err.message);
      if (err.status === 409) await onRefresh();
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pos-layout">
      <section className="catalog">
        <div className="pos-heading">
          <div>
            <div className="heading-context">
              <span className="open-indicator" />
              Counter is open
            </div>
            <h1>Point of sale</h1>
            <p>Good food. Great service. Let’s take an order.</p>
          </div>
          {showTableTools && <div className="table-availability">
            <Users size={19} />
            <div>
              <strong>
                {availableTables}
                <span> / {data.tables.length}</span>
              </strong>
              <small>tables available</small>
            </div>
          </div>}
        </div>
        <div className="catalog-toolbar">
          <div className="menu-search search-control">
            <Search size={19} />
            <input
              ref={searchRef}
              aria-label="Search menu"
              placeholder="Search for a dish…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <kbd>Ctrl K</kbd>
            {search && (
              <button
                aria-label="Clear menu search"
                className="icon-button"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {(showTableTools || (counterOnly && onViewTables)) && <div className="pos-toolbar-actions">
          <button
            className="button secondary table-picker-trigger"
            onClick={counterOnly ? onViewTables : () => setTablePicker(true)}
            disabled={!counterOnly && locked}
          >
            <LayoutTableIcon />
            <span>View tables</span>
          </button>
          </div>}
        </div>
        <AdaptiveActions          className="adaptive-nav category-tabs"
          role="group"
          aria-label="Menu categories"
         moreLabel="More categories">
          {categories.map(({ id, label }) => (
            <button key={id ?? "all"} type="button"
              className={"category-tab" + (!offerOnly && activeCategory.id === id ? " active" : "")}
              aria-pressed={!offerOnly && activeCategory.id === id}
              onClick={() => setCategoryId(id)}>
              {label}
              {!offerOnly && activeCategory.id === id && <span>{items.length}</span>}
            </button>
          ))}
          {activeOffers.length > 0 && <button type="button" className={"category-tab" + (offerOnly ? " active" : "")}
            aria-pressed={offerOnly} onClick={() => setCategoryId(offerOnly ? null : "special-offers")}>Special offers</button>}
          {canManageFilters && <button type="button" className="button secondary" onClick={() => setManagingFilters(true)}>Manage categories</button>}
        </AdaptiveActions>
        {managingFilters && <MenuFilterManager categoriesOnly groups={managedCategories}
          type={activeCategory.custom ? activeCategory.id : null} outletId={data.outlet.id}
          api={api} onRefresh={onRefresh} onClose={() => setManagingFilters(false)} onChange={setCategoryId} />}
        <div className="menu-section-title">
          <h2>
            {offerOnly ? "Special offers" : activeCategory.id ? activeCategory.label : "Something for every appetite"}
          </h2>
          <span>
            {items.length} {items.length === 1 ? "item" : "items"}
          </span>
        </div>
        {items.length ? (
          <div className="menu-grid">
            {items.map((item) => {
              const { Icon, color, word } = categoryStyle(item.category);
              const offerAmount = offerPerUnit(item.offer, itemPrice(item), now);
              const inCart=draftCount(draft.items,item.id);
              return (
                <button key={item.id}
                  disabled={locked || inCart>=99 || !canAddPortion(item.id,inCart)}
                  className={`menu-card ${(!item.available || item.availablePortions===0) ? "unavailable" : ""}`}
                  onClick={() => selectDish(item)}
                  aria-label={`Add ${item.name}, ${money(itemPrice(item))}`}
                >
                  <div className={`food-art art-${color}`}>
                    <span className="art-ring art-ring-one" />
                    <span className="art-ring art-ring-two" />
                    <div className="food-icon">
                      <Icon size={42} strokeWidth={1.2} />
                    </div>
                    {item.photoUrl && <img key={item.photoUrl} className="menu-card-photo" src={item.photoUrl}
                      alt="" loading="lazy" decoding="async" onError={event => {event.currentTarget.hidden = true;}}/>}
                    <span
                      className={`diet-mark ${item.vegetarian ? "veg" : "nonveg"}`}
                      aria-label={
                        item.vegetarian ? "Vegetarian" : "Non-vegetarian"
                      }
                    >
                      <span />
                    </span>
                    <span className="food-art-caption">{word}</span>
                    {(!item.available||item.availablePortions===0) && (
                      <span className="sold-out-label">{item.available?"Sold out":"Unavailable"}</span>
                    )}
                    {inCart > 0 && (
                      <span className="item-cart-count">{inCart} in order</span>
                    )}
                  </div>
                  <div className="menu-card-body">
                    <h3>{item.name}</h3>
                    <p>{item.description || item.category}</p>
                    {item.available&&item.availablePortions>0&&<small>{item.availablePortions} left</small>}
                    <div className="menu-card-footer">
                      <strong>{offerAmount > 0 && <del>{money(itemPrice(item))}</del>} {money(itemPrice(item) - offerAmount)}</strong>
                      <span className="add-item-icon">
                        <Plus size={18} />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="empty-state menu-empty">
            <Search size={34} />
            <h2>No dishes found</h2>
            <p>Try a different name or category.</p>
            <button
              className="button secondary"
              onClick={() => {
                setSearch("");
                setCategoryId(null);
              }}
            >
              Show all items
            </button>
          </div>
        )}
        <div className="catalog-footnote">
          <Leaf size={14} />
          <span>{!taxConfig.enabled ? "GST is disabled." : inclusive ? "Prices include GST." : "GST is added at billing."} A green mark indicates a vegetarian item.</span>
        </div>
      </section>
      <aside className="order-panel">
        <div className="order-panel-header">
          <div>
            <h2>
              {activeOrder ? activeOrder.number : "Current order"}
              <span className="order-count">
                {(activeOrder?.items.reduce(
                  (sum, item) => sum + item.quantity,
                  0,
                ) || 0) + count}
              </span>
            </h2>
            <span>
              {activeOrder
                ? `Opened at ${shortTime(activeOrder.createdAt)}`
                : "A fresh start, a good meal."}
            </span>
          </div>
          <button
            className="icon-button"
            aria-label="Start a new order"
            title="New order"
            disabled={locked}
            onClick={newOrder}
          >
            <Plus size={20} />
          </button>
        </div>
        {activeOrder?.orderType !== "delivery" && <div className="order-mode" role="group" aria-label="Order type">
          {[
            ...(canDineIn || activeOrder?.orderType === "dine-in" ? [["dine-in", Utensils, "Dine-in"]] : []),
            ["takeaway", ShoppingBag, "Takeaway"],
          ].map(([value, Icon, label]) => (
            <button
              key={value}
              className={
                (!activeOrder ? draft.orderType : activeOrder.orderType) ===
                value
                  ? "active"
                  : ""
              }
              aria-pressed={
                (!activeOrder ? draft.orderType : activeOrder.orderType) ===
                value
              }
              disabled={locked || !!activeOrder}
              onClick={() => update({ orderType: value })}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>}
        {!activeOrder && showTableTools && canUseCounter && serviceWorkflow === "both" && draft.orderType === "dine-in" && <label className="counter-service-picker">
          <input type="checkbox" checked={dineInCounter} disabled={locked}
            onChange={event => update({dineInCounter:event.target.checked,tableId:""})}/>
          Counter pickup for dine-in
        </label>}
        <div className="order-context">
          {needsOrderType ? (
            <p className="pending-note">Choose an available order type to continue with this draft.</p>
          ) : orderType === "dine-in" && !(activeOrder ? activeOrder.fulfillment === "counter" && !activeOrder.tableId : dineInCounter) ? (
            <button
              className={`table-select ${!activeOrder && !selectedTable ? "table-not-selected" : ""}`}
              disabled={locked}
              onClick={() => setTablePicker(true)}
            >
              <span className="table-select-icon">
                <Users size={18} />
              </span>
              <span>
                <strong>
                  {activeOrder?.tableName ||
                    selectedTable?.name ||
                    "Select a table"}
                </strong>
                <small>
                  {activeOrder
                    ? "Existing table order"
                    : selectedTable
                      ? `${selectedTable.seats} seats · ready for an order`
                      : "Choose where your guests are seated"}
                </small>
              </span>
              <ChevronDown size={16} />
            </button>
          ) : (
            <div className="takeaway-context">
              <ShoppingBag size={19} />
              <span>
                {(activeOrder?.orderType || draft.orderType) === "delivery"
                  ? "Delivery order"
                  : "Ready to go"}
                <small>{activeOrder?.customerName || "Counter pickup"}</small>
              </span>
            </div>
          )}
        </div>
        <p className="order-attribution">Taken by: <strong>{activeOrder ? activeOrder.createdBy?.name || "Not recorded" : data.user.name}</strong></p>
        {!activeOrder&&draft.newTableBill&&draft.orderType==='dine-in'&&<p className="table-group-bill-note">New separate bill at {selectedTable?.name}. Add a customer or group name below to identify it.</p>}
        <div className="order-lines">
          <div className="order-lines-heading">
            <span>Items</span>
            <span>Amount</span>
          </div>
          {activeOrder && (
            <>
              <div className="sent-label">
                <CircleCheck size={13} />
                {activeOrder.kitchenTickets?.length ? "Sent to kitchen" : pickupOrder ? "Counter collection" : "Ready to serve"}{" "}
                <span className={`pill status-${activeOrder.kitchenStatus}`}>
                  {activeOrder.tableId && activeOrder.kitchenStatus === "ready" && activeOrder.kitchenTickets?.some(ticket => ticket.kitchenStatus === "ready")
                    ? "Served" : statusLabel(activeOrder.kitchenStatus)}
                </span>
              </div>
              {groupBillItems(activeOrder.items).map((item) => (
                <div className="order-line saved-line" key={`saved-${item.id}`}>
                  <span className="saved-quantity">{item.quantity}×</span>
                  <div className="order-line-name">
                    <strong>{item.name}</strong>
                    <ItemExtraNames item={item}/>
                    <small>{money(item.pricePaise)} each</small>
                    {item.takeawayAddon && <small className="pos-takeaway-label">Takeaway</small>}
                    {canPackSaved && !item.takeawayAddon && <button type="button" className="pos-pack-button"
                      onClick={() => choosePacking(item, true)}>Pack for takeaway</button>}
                    {item.preparationMode === "counter" && <small>Counter item</small>}
                    {item.notes && <small>{item.notes}</small>}
                  </div>
                  <span className="line-amount">
                    {money(item.pricePaise * item.quantity)}
                  </span>
                </div>
              ))}
            </>
          )}
          {draft.items.length > 0 && activeOrder && (
            <div className="sent-label new-items-label">
              <Plus size={13} />
              New items
            </div>
          )}
          {dineInBeforeTakeaway(draft.items).map((item) => (
            <div className="order-line" key={JSON.stringify([item.menuItemId, Boolean(item.takeawayAddon), extrasKey(item.extras)])}>
              <span className="line-item-dot" />
              <div className="order-line-name">
                <strong>{item.name}</strong>
                <ItemExtraNames item={item}/>
                <small>{money(item.pricePaise)} each</small>
                {tableServiceDraft && item.takeawayAddon && <small className="pos-takeaway-label">Takeaway</small>}
                {tableServiceDraft && <button type="button" className="pos-pack-button" disabled={locked}
                  onClick={() => choosePacking(item)}>{item.takeawayAddon ? "Move to dine-in" : "Pack for takeaway"}</button>}
                {!(tableServiceDraft&&item.takeawayAddon)&&preparationFor(item.preparationMode,orderType)==="counter"&&<small>{
                  orderType==="takeaway"?(serviceWorkflow==="food-court"?"Pack at counter":"Pack only"):
                    orderType==="dine-in"&&(!pickupOrder||serviceWorkflow==="food-court")?"Plate & serve":"Ready to serve"
                }</small>}
                <div className="quantity-controls">
                  <button
                    aria-label={`Remove one ${item.name}`}
                    disabled={locked}
                    onClick={() => quantity(item,-1)}
                  >
                    {item.quantity === 1 ? (
                      <Trash2 size={12} />
                    ) : (
                      <Minus size={12} />
                    )}
                  </button>
                  <span>{item.quantity}</span>
                  <button
                    aria-label={`Add one ${item.name}`}
                    disabled={locked || draftCount(draft.items,item.menuItemId)>=99 || !canAddPortion(item.menuItemId,draftCount(draft.items,item.menuItemId))}
                    onClick={() => quantity(item,1)}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>
              <span className="line-amount">
                {money(item.pricePaise * item.quantity)}
              </span>
            </div>
          ))}
          {!activeOrder && !draft.items.length && (
            <div className="cart-empty">
              <div className="cart-empty-icon">
                <ShoppingBag size={31} strokeWidth={1.3} />
                <span>+</span>
              </div>
              <h3>Let’s fill this order.</h3>
              <p>
                Pick something delicious from
                <br />
                the menu to get started.
              </p>
            </div>
          )}
          {!activeOrder && draft.items.length > 0 && (
            <div className="cart-notes">
              <label className="field compact-field">
                Customer name / group <span>(optional)</span>
                <input
                  value={draft.customerName}
                  maxLength={80}
                  placeholder="Add a name"
                  disabled={locked}
                  onChange={(event) =>
                    update({ customerName: event.target.value })
                  }
                />
              </label>
              <label className="field compact-field">
                Kitchen note <span>(optional)</span>
                <input
                  value={draft.notes}
                  maxLength={300}
                  placeholder="Allergies, preferences…"
                  disabled={locked}
                  onChange={(event) => update({ notes: event.target.value })}
                />
              </label>
            </div>
          )}
        </div>
        {!activeOrder && payNow && billingWrite && (manualDiscount || manualRound) && <div className="pos-adjustment">
          {manualDiscount && <>
            <label className="pos-adjustment-toggle"><input type="checkbox" checked={draft.applyDiscount} disabled={locked}
              onChange={event => update({applyDiscount: event.target.checked})}/> Apply discount</label>
            {draft.applyDiscount && <>
              <div className="pos-discount-inputs">
                <select aria-label="Discount type" value={draft.discountType} disabled={locked}
                  onChange={event => update({discountType:event.target.value, discountValue:""})}>
                  <option value="percent">% Off</option><option value="fixed">₹ Less</option>
                </select>
                <input aria-label="Discount value" type="number" min="0" step=".01" inputMode="decimal" placeholder="0"
                  disabled={locked} value={draft.discountValue} onChange={event => update({discountValue:event.target.value})}/>
              </div>
              <small>Applies to items without a special offer.</small>
              {discountInvalid && <p className="error-message" role="alert">Enter a discount within the eligible item subtotal.</p>}
            </>}
          </>}
          {manualRound && <label className="pos-adjustment-toggle"><input type="checkbox"
            checked={roundOffMode === "nearest"} disabled={locked}
            onChange={event => update({roundMode:event.target.checked ? "nearest" : "none"})}/> Round to nearest rupee</label>}
        </div>}
        <div className="order-totals">
          {billAmountRows({
            subtotalPaise: subtotal,
            packagingFeePaise: packagingFee,
            deliveryFeePaise: deliveryFee,
            discountPaise: discountAmount,
            baseSubtotalPaise: savedTotals ? activeOrder.baseSubtotalPaise : estimatedParts.base,
            packagingTaxablePaise: savedTotals
              ? activeOrder.items.reduce((sum, item) => sum + (item.packagingTaxablePaise || 0), 0)
              : estimatedParts.packaging,
            taxConfig,
            taxPaise: tax,
            cgstPaise: cgst,
            sgstPaise: sgst,
            unallocatedTaxPaise: draft.items.length ? 0 : activeOrder?.unallocatedTaxPaise,
            taxablePaise,
            taxMode,
            roundOffPaise: roundOff,
            loyaltyPoints: activeOrder?.loyaltyPoints,
          }).map(([label, amount]) => (
            <div key={label}><span>{label}</span><span>{amount}</span></div>
          ))}
          <div className="grand-total">
            <strong>Grand Total</strong>
            <strong>{money(total)}</strong>
          </div>
        </div>
        {showTableAdjustments && (manualDiscount || manualRound) && (
          <div className="pos-table-bill-adjustments">
            <CurrentBillEditor order={activeOrder} showAddItems={false} allowsDiscount={manualDiscount} allowsRoundOff={manualRound}
              locked={locked || draft.items.length > 0} mutate={adjustTableBill} onDiscountDirty={setDiscountDirty}
              onRoundOff={discountDirty ? undefined : () => setDiscount("roundoff")}/>
          </div>
        )}
        <div className="order-actions">
          {storageError && (
            <div className="error-message" role="alert">
              Device storage is unavailable. Keep this page open until your
              order is saved.
            </div>
          )}
          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}
          {unavailableDraft&&!draft.pending&&<p className="error-message" role="status">
            Stock changed for {unavailableDraft.name}. Reduce the quantity or remove the item to continue.
          </p>}
          {closedSelection && !draft.pending && draft.items.length > 0 && <p className="pending-note">
            The previous bill is no longer open. These unsent items will go on a separate bill.
          </p>}
          {draft.pending && !busy && (
            <p className="pending-note">
              <AlertCircle size={14} />
              Save result unconfirmed. Retry the same request.
            </p>
          )}
          {draft.items.length > 0 || draft.pending ? (
            <button
              className="button primary send-order"
              disabled={busy || needsOrderType || (!draft.pending&&Boolean(unavailableDraft))}
              onClick={save}
            >
              {busy ? (
                <Spinner label="Saving order…" />
              ) : (
                <>
                  <ChefHat size={18} />
                  {draft.pending
                    ? "Retry saved request"
                    : payNow ? canSettle ? "Proceed to payment" : "Send to cashier"
                    : activeOrder ? draftNeedsKitchen ? "Send new items" : "Add ready-to-serve items"
                    : draftNeedsKitchen ? "Send to kitchen" : "Save ready-to-serve order"}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          ) : activeOrder ? (
            <button
              className="button primary send-order"
              disabled={!canSettle || busy || discountDirty}
              onClick={() => setPayment(activeOrder)}
            >
              <ReceiptText size={18} />
              {canSettle ? payNow ? "Proceed to payment" : "Settle bill" : "Awaiting cashier settlement"}
              <ArrowRight size={17} />
            </button>
          ) : (
            <button className="button primary send-order" disabled>
              <ChefHat size={18} />
              Send to kitchen
              <ArrowRight size={17} />
            </button>
          )}
          {activeOrder && !isOpenTableBill(activeOrder) && (manualDiscount || manualRound) && (
            <button
              className="discount-button"
              disabled={busy || !!draft.pending || !billingWrite || draft.items.length > 0}
              onClick={() => setDiscount(true)}
            >
              {manualDiscount && manualRound ? "Discount & round-off" : manualDiscount ? "Apply discount" : "Round-off"}
            </button>
          )}
          {activeOrder && (
            <div className="secondary-order-actions">
              {!preparedOrder && activeOrder.kitchenTickets?.length > 0 && <button
                className="button ghost"
                disabled={busy || !!draft.pending}
                onClick={() => onPrint("kot", activeOrder)}
              >
                <Printer size={15} />
                Print KOT
              </button>}
              <button
                className="button ghost"
                disabled={busy || !!draft.pending || draft.items.length > 0}
                title={draft.items.length ? "Save the added items before previewing the bill" : undefined}
                onClick={() => setBillPreview(true)}
              >
                <ReceiptText size={15} />
                Preview bill
              </button>
            </div>
          )}
          <span className="draft-saved">
            <Save size={11} />
            {draft.items.length
              ? "Unsent draft saved on this device"
              : activeOrder
                ? "Order saved in local database"
                : "Ready when you are"}
          </span>
        </div>
      </aside>
      {extraDish && <Modal title={extraDish.name} onClose={() => setExtraDishId(null)} footer={<>
        <button type="button" className="button secondary" onClick={() => setExtraDishId(null)}>Cancel</button>
        <button type="button" className="button primary" disabled={locked || !extraDish.available ||
          chosenExtras.length !== selectedExtraIds.length || draftCount(draft.items, extraDish.id) >= 99 ||
          !canAddPortion(extraDish.id, draftCount(draft.items, extraDish.id))}
          onClick={() => { add(extraDish, chosenExtras); setExtraDishId(null); }}>
          Add to order · {money(itemPrice(extraDish) + extrasTotal(chosenExtras))}
        </button>
      </>}>
        <MenuExtraChoices extras={extraDish.extras || []} selected={selectedExtraIds} onChange={setSelectedExtraIds}/>
      </Modal>}
      {packing && <Modal
        title={packing.item.takeawayAddon ? "Move to dine-in" : "Pack for takeaway"}
        description={packing.item.name + " · " + packing.item.quantity + " available"}
        onClose={() => { if (!busy) setPacking(null); }}
        footer={<>
          <button type="button" className="button secondary" disabled={busy} onClick={() => setPacking(null)}>Cancel</button>
          <button type="submit" className="button primary" form="pos-packing-form" disabled={busy}>
            {packing.item.takeawayAddon ? "Move selected portions" : "Pack selected portions"}
          </button>
        </>}
      >
        <form id="pos-packing-form" onSubmit={submitPacking}>
          <label className="field">Quantity
            <input type="number" min="1" max={packing.item.quantity} step="1" required value={packingQuantity}
              disabled={busy} onChange={event => setPackingQuantity(event.target.value)} />
          </label>
          {packingError && <p className="error-message" role="alert">{packingError}</p>}
        </form>
      </Modal>}
      {tablePicker && (
        <Modal
          title="Your tables"
          onClose={closeTablePicker}
          wide
          footer={
            <div className="table-legend">
              <span>
                <i className="legend-available" />
                Available
              </span>
              <span>
                <i className="legend-occupied" />
                Occupied
              </span>
              <span>Occupied table: choose an existing bill or start a separate bill.</span>
            </div>
          }
        >
          <div className="table-picker-summary">
            <p>Find a place for your next great meal.</p>
            <span>{availableTables} tables available</span>
          </div>
          <div className="tables-grid">
            {data.tables.map((table) => {
              const order = data.orders.find((value) =>
                sameId(value.id, table.orderId),
              );
              return (
                <button
                  className={`restaurant-table ${table.status} ${sameId(activeOrder?.tableId || draft.tableId, table.id) ? "selected" : ""}`}
                  key={table.id}
                  onClick={() => chooseTable(table)}
                  disabled={locked||table.state==='maintenance'}
                >
                  <span className="restaurant-table-top">
                    <Users size={16} />
                    <span>{table.seats} seats</span>
                  </span>
                  <strong>{table.name}</strong>
                  <span>
                    {table.status === "occupied"
                      ? (table.orderCount||1)>1?`${table.orderCount} open bills`:order
                        ? money(order.totalPaise)
                        : "Occupied"
                      : "Available"}
                  </span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
      {billTable&&<SharedTableBills table={billTable} orders={data.orders.filter(order=>sameId(order.tableId,billTable.id)&&order.status==='open')} onOpen={openTableBill} onNew={startTableBill} onClose={closeBillTable}/>}
      {discount && activeOrder && (
        <DiscountModal
          order={activeOrder}
          allowDiscount={discount !== "roundoff" && manualDiscount} allowRoundOff={manualRound}
          initialRoundMode={discount === "roundoff" ? "manual" : undefined}
          api={api}
          outletId={data.outlet.id}
          onClose={closeDiscount}
          onSaved={async (order) => {
            setAdjustedBill(order);
            setDiscount(false);
            await onRefresh();
            onNotice("Bill discount updated.");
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
          onPaid={paid}
          onPrint={onPrint}
        />
      )}
      {billPreview && activeOrder && <BillPreviewModal order={activeOrder} outlet={data.outlet}
        onClose={() => setBillPreview(false)} onPrint={onPrint} />}
    </div>
  );
}
function LayoutTableIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="5" y="5" width="10" height="10" rx="2" />
      <path d="M7 2h6M7 18h6M2 7v6m16-6v6" strokeLinecap="round" />
    </svg>
  );
}
