import RefreshButton from "./RefreshButton.jsx";
import React, { useRef, useState } from 'react';
import {
  ChefHat, CircleAlert, ClipboardList, CookingPot, PackageCheck, Plus,
  Settings2, ShoppingBag, Trash2,
} from 'lucide-react';
import { command, money } from './business-data.js';
import { Modal, Spinner } from './ui.jsx';
import { Empty, Metric, Panel, useWorkspace } from './WorkspaceKit.jsx';
import './cooking-workspace.css';

const portionNumber = new Intl.NumberFormat('en-IN');
const materialNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const recordedAt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

const fields = [
  { key: 'prepared', label: 'Prepared', detail: 'Portions cooked', icon: CookingPot },
  { key: 'reserved', label: 'Reserved', detail: 'Portions on open bills', icon: ClipboardList, tone: 'amber' },
  { key: 'sold', label: 'Sold', detail: 'Portions on paid bills', icon: ShoppingBag, tone: 'purple' },
  { key: 'available', label: 'Remaining', detail: 'Portions available to sell', icon: PackageCheck, tone: 'green' },
  { key: 'wastage', label: 'Wastage', detail: 'Portions discarded', icon: Trash2, tone: 'amber' },
];

const formatPortions = (value) => portionNumber.format(value ?? 0);
const formatQuantity = (value) => materialNumber.format(value / 1000);
const formatRecordedAt = (value) => value ? recordedAt.format(new Date(value)) : '—';
const maximumBatchPortions = 999999;

function useCookingWriter(api, outletId, onSaved) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const writing = useRef(false);
  const pending = useRef(new Map());

  async function save(path, values, message) {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError('');
    const intent = JSON.stringify([path, values]);
    const commandId = pending.current.get(intent) ?? command();
    pending.current.set(intent, commandId);
    try {
      await api(path, { method: 'POST', body: { outletId, commandId, ...values } });
      pending.current.delete(intent);
      onSaved(message);
      return true;
    } catch (failure) {
      if (failure.status >= 400 && failure.status < 500) pending.current.delete(intent);
      setError(failure.message);
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return { busy, error, save, clearError: () => setError('') };
}

function CookingDialog({ title, writer, onClose, onSubmit, submitLabel, disabled, children }) {
  const close = () => { if (!writer.busy) onClose(); };
  return <Modal title={title} className="cooking-dialog" onClose={close} footer={
    <>
      <button type="button" className="button secondary" onClick={close} disabled={writer.busy}>Cancel</button>
      <button type="submit" form="cooking-action" className="button primary" disabled={disabled || writer.busy}>
        {writer.busy ? <Spinner label="Saving…" /> : submitLabel}
      </button>
    </>
  }>
    <form id="cooking-action" className="wx-form" onSubmit={async (event) => {
      event.preventDefault();
      if (!disabled && !writer.busy && await onSubmit()) onClose();
    }}>
      {children}
      {writer.error && <p role="alert" className="error-message">{writer.error}</p>}
    </form>
  </Modal>;
}

function IngredientPreview({ recipe, quantity }) {
  const ingredients = recipe.map((ingredient) => {
    const required = ingredient.quantityMilli * quantity;
    return { ...ingredient, required, short: required > ingredient.stockMilli };
  });
  const costPaise = ingredients.reduce((sum, ingredient) =>
    sum + Math.round(ingredient.quantityMilli * ingredient.unitCostPaise / 1000) * quantity, 0);

  return <section className="cooking-ingredient-preview" aria-label="Ingredient use for this batch">
    <div className="cooking-ingredient-heading">
      <strong>Ingredients for {formatPortions(quantity)} portions</strong>
      <span>Estimated cost <b>{money(costPaise)}</b></span>
    </div>
    <ul className="cooking-ingredient-list">
      {ingredients.map((ingredient) => <li key={ingredient.materialId}>
        <span>{ingredient.name}</span>
        <strong>{formatQuantity(ingredient.required)} {ingredient.unit}</strong>
        {ingredient.short && <small>Only {formatQuantity(ingredient.stockMilli)} {ingredient.unit} in stock</small>}
      </li>)}
    </ul>
  </section>;
}

function PrepareBatchDialog({ dishes, firstDish, writer, onClose }) {
  const [menuItemId, setMenuItemId] = useState(firstDish || dishes[0]?.id || '');
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const dish = dishes.find((product) => product.id === menuItemId);
  const portions = Number(quantity);
  const validPortions = Number.isSafeInteger(portions) && portions >= 1 && portions <= maximumBatchPortions;
  const shortage = validPortions && dish?.recipe.some((ingredient) =>
    ingredient.quantityMilli * portions > ingredient.stockMilli);

  return <CookingDialog title="Record prepared batch" writer={writer} onClose={onClose}
    submitLabel="Record batch" disabled={!dish || !validPortions || shortage}
    onSubmit={() => writer.save('/api/inventory/cooking/batches', {
      menuItemId, quantity: portions, notes: notes.trim(),
    }, `Recorded ${formatPortions(portions)} portions of ${dish.name}.`)}>
    <label>Dish
      <select required value={menuItemId} onChange={(event) => setMenuItemId(event.target.value)} disabled={writer.busy}>
        <option value="" disabled>Select a tracked dish</option>
        {dishes.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
      </select>
    </label>
    <label>Portions prepared
      <input type="number" inputMode="numeric" min="1" max={maximumBatchPortions} step="1" required placeholder="e.g. 40"
        value={quantity} onChange={(event) => setQuantity(event.target.value)} disabled={writer.busy} />
    </label>
    {dish && validPortions && <IngredientPreview recipe={dish.recipe} quantity={portions} />}
    {shortage && <p className="cooking-form-note" role="status">Reduce the number of portions or replenish the ingredients shown above.</p>}
    <label>Batch notes (optional)
      <textarea maxLength="500" value={notes} onChange={(event) => setNotes(event.target.value)} disabled={writer.busy} />
    </label>
  </CookingDialog>;
}

function WasteDialog({ batch, writer, onClose }) {
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const portions = Number(quantity);
  const validPortions = Number.isSafeInteger(portions) && portions >= 1 && portions <= batch.available;
  return <CookingDialog title="Record prepared wastage" writer={writer} onClose={onClose}
    submitLabel="Record wastage" disabled={!validPortions || !reason.trim()}
    onSubmit={() => writer.save(`/api/inventory/cooking/batches/${encodeURIComponent(batch.id)}/waste`, {
      quantity: portions, reason: reason.trim(),
    }, `Recorded ${formatPortions(portions)} discarded portions.`)}>
    <p className="cooking-form-note"><strong>{batch.name}</strong> · {formatPortions(batch.available)} unreserved portions available</p>
    <label>Portions discarded
      <input type="number" inputMode="numeric" min="1" max={Math.max(1, batch.available)} step="1" required
        value={quantity} onChange={(event) => setQuantity(event.target.value)} disabled={writer.busy} />
    </label>
    <label>Reason for wastage
      <textarea required maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} disabled={writer.busy} />
    </label>
  </CookingDialog>;
}

function DishTrackingDialog({ products, writer, onClose, onNavigate }) {
  const [selected, setSelected] = useState('');
  const dish = products.find((product) => product.id === selected);
  const stockCommitted = dish?.enabled && (dish.available > 0 || dish.reserved > 0);
  const canEnable = dish?.canPrepare ?? Boolean(dish?.recipe.length);

  return <CookingDialog title="Manage dish tracking" writer={writer} onClose={onClose}
    submitLabel={dish?.enabled ? 'Stop tracking' : 'Start tracking'}
    disabled={!dish || stockCommitted || (!dish.enabled && !canEnable)}
    onSubmit={() => writer.save('/api/inventory/cooking/products', { menuItemId: selected, enabled: !dish.enabled },
      dish.enabled ? `Stopped batch tracking for ${dish.name}.` : `Batch tracking enabled for ${dish.name}.`)}>
    <label>Menu dish
      <select required value={selected} disabled={writer.busy} onChange={(event) => { setSelected(event.target.value); writer.clearError(); }}>
        <option value="" disabled>Select a dish</option>
        {products.map((product) => <option key={product.id} value={product.id}>
          {product.name}{product.enabled ? ' · Tracking on' : ''}
        </option>)}
      </select>
    </label>
    {dish?.enabled ? <p className="cooking-form-note">{stockCommitted
      ? 'Sell, release or record wastage for all remaining portions before turning off batch tracking.'
      : 'New sales will use regular recipe stock deduction when tracking is turned off.'}</p>
      : dish && !canEnable ? <div className="cooking-form-note">
        <p>This dish needs a recipe with active ingredients before you can track prepared batches.</p>
        {onNavigate && <button type="button" className="text-button" onClick={() => onNavigate('inventory')}>Open inventory recipes</button>}
      </div> : <p className="cooking-form-note">Cooking a tracked dish uses its recipe ingredients. Saved open bills reserve the portions, payment marks them sold and cancellation releases them.</p>}
  </CookingDialog>;
}

function DishStock({ products, onPrepare }) {
  return <Panel title="Portions by dish" subtitle="Open bills reserve portions. Payment marks them sold, and cancellation releases them for sale.">
    {products.length === 0 ? <Empty>No dishes are tracked yet. Enable batch tracking for a dish with a recipe to begin.</Empty> :
      <ul className="cooking-dish-list">
        {products.map((product) => <li key={product.id} className="cooking-dish">
          <div className="cooking-dish-title">
            <h3>{product.name}</h3>
            <span className={`cooking-status ${product.available > 0 ? 'has-portions' : ''}`}>
              {product.available > 0 ? 'Available' : 'No portions left'}
            </span>
          </div>
          <dl className="cooking-dish-counts">
            {fields.map(({ key, label }) => <div key={key}>
              <dt>{label}</dt><dd>{formatPortions(product[key])}</dd>
            </div>)}
          </dl>
          {onPrepare && <button type="button" className="button secondary" onClick={() => onPrepare(product.id)}
            disabled={!product.canPrepare} aria-label={`Record batch for ${product.name}`}>
            <Plus size={16} /> Record batch
          </button>}
        </li>)}
      </ul>}
  </Panel>;
}

function BatchHistory({ batches, products, onWaste }) {
  const [dish, setDish] = useState('all');
  const [status, setStatus] = useState('all');
  const [limit, setLimit] = useState(12);
  const dishNames = new Map(products.map(({ id, name }) => [id, name]));
  for (const batch of batches) if (!dishNames.has(batch.menuItemId)) dishNames.set(batch.menuItemId, batch.name);
  const filtered = batches.filter((batch) => (dish === 'all' || dish === batch.menuItemId) &&
    (status === 'all' || (status === 'remaining' ? batch.available > 0 : batch.available === 0)));
  const visible = filtered.slice(0, limit);
  const showWaste = (batch) => onWaste && batch.available > 0 &&
    <button type="button" className="button ghost cooking-waste-action" onClick={() => onWaste(batch.id)}>
      <Trash2 size={15} /> Record wastage
    </button>;
  const batchLabel = (batch) => <>
    <strong>{batch.name}</strong>
    <small>{formatRecordedAt(batch.createdAt)}{batch.notes ? ` · ${batch.notes}` : ''}</small>
  </>;
  return <Panel title="Batch history" subtitle="Most recent batches for this outlet. Times are shown in India Standard Time.">
    <div className="cooking-filters wx-form">
      <label>Dish
        <select value={dish} onChange={(event) => { setDish(event.target.value); setLimit(12); }}>
          <option value="all">All dishes</option>
          {[...dishNames].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label>Stock status
        <select value={status} onChange={(event) => { setStatus(event.target.value); setLimit(12); }}>
          <option value="all">All batches</option>
          <option value="remaining">Portions remaining</option>
          <option value="allocated">No portions remaining</option>
        </select>
      </label>
    </div>
    {visible.length === 0 ? <Empty>{batches.length ? 'No batches match these filters.' : 'No prepared batches recorded.'}</Empty> : <>
      <div className="wx-table-wrap cooking-batch-table">
        <table aria-label="Prepared batch history">
          <thead><tr>
            <th scope="col">Batch</th>
            {fields.map(({ key, label }) => <th scope="col" key={key}>{label}</th>)}
            <th scope="col">Cost</th>
            {onWaste && <th scope="col">Action</th>}
          </tr></thead>
          <tbody>{visible.map((batch) => <tr key={batch.id}>
            <td className="cooking-batch-title">{batchLabel(batch)}</td>
            {fields.map(({ key }) => <td key={key}>{formatPortions(batch[key])}</td>)}
            <td>{money(batch.costPaise)}</td>
            {onWaste && <td>{showWaste(batch)}</td>}
          </tr>)}</tbody>
        </table>
      </div>
      <ul className="cooking-batch-cards">
        {visible.map((batch) => <li key={batch.id}>
          <div className="cooking-batch-title">{batchLabel(batch)}</div>
          <dl>
            {fields.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{formatPortions(batch[key])}</dd></div>)}
            <div><dt>Cost</dt><dd>{money(batch.costPaise)}</dd></div>
          </dl>
          {showWaste(batch)}
        </li>)}
      </ul>
    </>}
    {filtered.length > limit && <div className="cooking-show-more">
      <button type="button" className="button secondary" onClick={() => setLimit((value) => value + 12)}>Show more batches</button>
    </div>}
  </Panel>;
}

function PortionSizesDialog({ products, sizes, writer, onClose }) {
  const variants = products.filter(product => !product.enabled);
  const bases = products.filter(product => product.enabled);
  const [menuItemId, setItem] = useState(variants[0]?.id ?? '');
  const [baseItemId, setBase] = useState(sizes.find(size => size.menuItemId === menuItemId)?.baseItemId ?? '');
  const [units, setUnits] = useState(sizes.find(size => size.menuItemId === menuItemId)?.units ?? 1);
  function choose(id) {
    const saved = sizes.find(size => size.menuItemId === id);
    setItem(id);
    setBase(saved?.baseItemId ?? '');
    setUnits(saved?.units ?? 1);
  }
  return <CookingDialog title="Link serving sizes to a shared batch" writer={writer} onClose={onClose}
    submitLabel="Save serving size" disabled={!menuItemId || (baseItemId && (!Number.isInteger(Number(units)) || units < 1 || units > 1000))}
    onSubmit={() => writer.save('/api/inventory/cooking/portion-sizes', {menuItemId,baseItemId:baseItemId || null,units:Number(units)}, 'Serving size saved.')}>
    <p className="cooking-form-note">Use the smallest serving as one batch unit. For example, map the batch recipe per quarter, record 200 units for a 50-full-plate batch, and link half at 2 units and full at 4. Recipes on the linked menu items are for extra ingredients served with that size.</p>
    <label>Menu item<select required value={menuItemId} onChange={event => choose(event.target.value)}>
      <option value="" disabled>Select a serving size</option>
      {variants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>Shared batch<select value={baseItemId} onChange={event => setBase(event.target.value)}>
      <option value="">None</option>
      {bases.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {baseItemId && <label>Batch units per serving<input type="number" required min="1" max="1000" step="1" value={units} onChange={event => setUnits(event.target.value)} /></label>}
  </CookingDialog>;
}

export default function CookingWorkspace({ data, api, onNotice, onNavigate }) {
  const outletId = data.outlet.id;
  const remote = useWorkspace(api, `/api/inventory/cooking?outletId=${encodeURIComponent(outletId)}`);
  const [dialog, setDialog] = useState(null);
  const permittedToWrite = data.user.role === 'owner' || data.user.permissions?.inventory?.write;
  const writer = useCookingWriter(api, outletId, (message) => {
    remote.refresh();
    onNotice?.(message);
  });

  const record = remote.value;
  const products = record?.products || [];
  const tracked = products.filter((product) => product.enabled);
  const eligible = tracked.filter((product) => product.canPrepare);
  const wasteBatch = dialog?.type === 'waste' && record?.batches.find((batch) => batch.id === dialog.id);
  const open = (next) => { writer.clearError(); setDialog(next); };
  const close = () => { writer.clearError(); setDialog(null); };

  return <section className="wx-page cooking-page">
    <header className="wx-page-heading cooking-page-heading">
      <div className="cooking-heading-title">
        <span className="cooking-heading-icon"><ChefHat size={24} /></span>
        <div><h1>Cooking batches</h1><p>Use batches for food cooked in advance. For ingredients used per plate, set up a recipe in Inventory.</p></div>
      </div>
      <div className="wx-actions">
        {onNavigate && <button className="button secondary" type="button" onClick={() => onNavigate('inventory')}>Set up per-plate ingredients</button>}
        {permittedToWrite && <>
          <button type="button" className="button secondary" onClick={() => open({ type: 'tracking' })} disabled={!record}>
            <Settings2 size={16} /> Manage dish tracking
          </button>
          <button type="button" className="button secondary" onClick={() => open({type:'sizes'})} disabled={!eligible.length}>
            Link serving sizes
          </button>
          <button type="button" className="button primary" onClick={() => open({ type: 'prepare' })} disabled={!eligible.length}>
            <Plus size={17} /> Record batch
          </button>
        </>}
        <RefreshButton label="Refresh cooking batches" onClick={remote.refresh} disabled={remote.loading} />
      </div>
    </header>
    {remote.error && <p className="cooking-warning" role="alert"><CircleAlert size={17} />
      {record ? 'Could not refresh the batches. Last loaded counts are shown.' : remote.error}
    </p>}
    {!record && remote.loading && <p className="wx-state" role="status">Loading cooking batches…</p>}
    {record && <>
      <div className="wx-metrics cooking-metrics" aria-label="Prepared food totals for this outlet">
        {fields.map(({ key, ...field }) => <Metric {...field} key={key} value={formatPortions(record.summary[key])} />)}
      </div>
      <DishStock products={tracked} onPrepare={permittedToWrite ? (id) => open({ type: 'prepare', id }) : undefined} />
      {record.sizes?.length > 0 && <Panel title="Shared batch servings">
        <ul>{record.sizes.map(size => {
          const item = products.find(product => product.id === size.menuItemId);
          const base = products.find(product => product.id === size.baseItemId);
          return <li key={size.menuItemId}><strong>{item?.name}</strong> · {size.units} units of {base?.name} · {formatPortions(Math.floor((base?.available ?? 0) / size.units))} available</li>;
        })}</ul>
      </Panel>}
      <BatchHistory batches={record.batches} products={products}
        onWaste={permittedToWrite ? (id) => open({ type: 'waste', id }) : undefined} />
    </>}
    {permittedToWrite && dialog?.type === 'tracking' && <DishTrackingDialog products={products} writer={writer} onClose={close} onNavigate={onNavigate} />}
    {permittedToWrite && dialog?.type === 'sizes' && <PortionSizesDialog products={products} sizes={record?.sizes ?? []} writer={writer} onClose={close} />}
    {permittedToWrite && dialog?.type === 'prepare' && <PrepareBatchDialog dishes={eligible} firstDish={dialog.id} writer={writer} onClose={close} />}
    {permittedToWrite && wasteBatch && <WasteDialog batch={wasteBatch} writer={writer} onClose={close} />}
  </section>;
}
