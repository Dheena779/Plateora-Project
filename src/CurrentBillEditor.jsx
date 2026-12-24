import React, {useState} from "react";
import {Plus} from "lucide-react";
import {money} from "./ui.jsx";
import { extrasTotal } from "../server/menu-extras.mjs";
import MenuExtraChoices from "./MenuExtraChoices.jsx";

export default function CurrentBillEditor({order, data, locked, allowsDiscount, allowsRoundOff, mutate, onRoundOff, showAddItems = true, onDiscountDirty}) {
  const [adding, setAdding] = useState(false);
  const [pendingRoundMode, setPendingRoundMode] = useState(null);
  const [takeawayAddon,setTakeawayAddon]=useState(false);
  const tableBill=order.orderType==="dine-in"&&Boolean(order.tableId)&&order.source==="pos";
  const [dish, setDish] = useState("");
  const [extraIds, setExtraIds] = useState([]);
  const [quantity, setQuantity] = useState("1");
  const [discountOpen, setDiscountOpen] = useState(Boolean(order.discountValue));
  const [discountType, setDiscountType] = useState(order.discountType || "percent");
  const [discountValue, setDiscountValue] = useState(order.discountType === "fixed" ?
    String(order.discountValue / 100) : order.discountType ? String(order.discountValue) : "");
  const eligibleSubtotal = order.items.filter(item => !item.offerUnitPaise)
    .reduce((sum, item) => sum + item.pricePaise * item.quantity, 0);
  const menu = data?.menu.filter(item => item.available);
  const price = item => order.standardPricing ? item.pricePaise :
    item.channelPrices?.[order.channel || order.orderType] ?? item.pricePaise;

  const selected=menu?.find(item=>item.id===dish);
  const extras = (selected?.extras || []).filter(extra => extraIds.includes(extra.id));
  const packagingFee=takeawayAddon&&data?.outlet.takeawayPackagingEnabled&&selected
    ? (selected.takeawayPackagingFeePaise??data.outlet.takeawayPackagingFeePerItemPaise??0)*Number(quantity) : 0;
  async function addItem(event) {
    event.preventDefault();
    if (await mutate("items", {items: [{
      menuItemId: dish,
      quantity: Number(quantity),
      ...(tableBill && takeawayAddon && {takeawayAddon:true}),
      ...(extras.length > 0 && {extraIds, expectedExtrasPaise: extrasTotal(extras)}),
    }]}, "Item added to current bill.")) {
      setDish("");
      setExtraIds([]);
      setTakeawayAddon(false);
      setQuantity("1");
      setAdding(false);
    }
  }

  async function discount(event) {
    event.preventDefault();
    const value = discountType === "fixed" ? Math.round(Number(discountValue) * 100) : Number(discountValue);
    if (await mutate("discount", {type: discountType, value, reason: "POS bill discount"}, "Discount saved."))
      onDiscountDirty?.(false);
  }

  async function toggleDiscount(checked) {
    if (checked || !order.discountValue ||
        await mutate("discount", {type: order.discountType, value: 0, reason: "POS bill discount removed"}, "Discount removed.")) {
      if (!checked) {
        setDiscountValue("");
        onDiscountDirty?.(false);
      }
      setDiscountOpen(checked);
    }
  }

  async function toggleRoundOff(checked) {
    const mode = checked ? "nearest" : "none";
    setPendingRoundMode(mode);
    try {
      await mutate("roundoff", {mode}, "Round-off updated.");
    } finally {
      setPendingRoundMode(null);
    }
  }

  return <div className="current-bill-editor">
    {showAddItems && order.fulfillment !== "prepacked" && <>
      <button className="button secondary" type="button" aria-expanded={adding} disabled={locked}
        onClick={() => setAdding(value => !value)}><Plus size={16}/>Add items to this order</button>
      {adding && <form className="bill-add-item-row" onSubmit={addItem}>
        <label className="field">Menu item<select aria-label="Menu item" required disabled={locked} value={dish} onChange={event => { setDish(event.target.value); setExtraIds([]); }}>
          <option value="">Choose a dish</option>
          {menu.map(item => <option value={item.id} key={item.id}>{item.name} · {money(price(item))}</option>)}
        </select></label>
        <label className="field">Quantity<input aria-label="Quantity" type="number" min="1" max="99" required disabled={locked}
          value={quantity} onChange={event => setQuantity(event.target.value)}/></label>
        <button className="button primary" disabled={locked || !selected || extras.length !== extraIds.length}>
          Add to bill{selected?.extras?.length > 0 && " · " + money((price(selected) + extrasTotal(extras)) * Number(quantity))}
        </button>
        {selected?.extras?.length > 0 && <MenuExtraChoices extras={selected.extras} selected={extraIds} onChange={setExtraIds} disabled={locked}/>}
        {tableBill&&<label className="bill-takeaway-option"><input type="checkbox" checked={takeawayAddon} disabled={locked}
          onChange={event=>setTakeawayAddon(event.target.checked)}/> Pack for takeaway{packagingFee>0&&<small> · Packaging {money(packagingFee)}</small>}</label>}
      </form>}
    </>}
    {(allowsDiscount || allowsRoundOff) && <div className="pos-adjustment saved-bill-adjustment">
      {allowsDiscount && <>
        <label className="pos-adjustment-toggle"><input type="checkbox" checked={discountOpen} disabled={locked}
          onChange={event => toggleDiscount(event.target.checked)}/>Apply discount</label>
        {discountOpen && <form className="bill-discount-row" onSubmit={discount}>
          <label className="field">Discount type<select aria-label="Discount type" value={discountType} disabled={locked}
            onChange={event => {setDiscountType(event.target.value);setDiscountValue("");onDiscountDirty?.(true);}}>
            <option value="percent">% Off</option><option value="fixed">₹ Less</option>
          </select></label>
          <label className="field">Discount value<input aria-label="Discount value" type="number" min="0" step=".01" required disabled={locked}
            max={discountType === "percent" ? 100 : eligibleSubtotal / 100} value={discountValue}
            onChange={event => {setDiscountValue(event.target.value);onDiscountDirty?.(true);}}/></label>
          <button className="button secondary" disabled={locked}>Save discount</button>
        </form>}
      </>}
      {allowsRoundOff && <div className="bill-round-controls">
        <label className="pos-adjustment-toggle"><input type="checkbox" checked={(pendingRoundMode ?? order.roundOffMode) === "nearest"} disabled={locked}
          onChange={event => toggleRoundOff(event.target.checked)}/>Round to nearest rupee</label>
        <button type="button" className="text-button" disabled={locked || !onRoundOff} onClick={onRoundOff}>Set final amount</button>
      </div>}
    </div>}
  </div>;
}
