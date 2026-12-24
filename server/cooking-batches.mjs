import { randomUUID } from 'node:crypto';

export const COOKING_TABLES = ['cooking_products', 'cooking_batches', 'cooking_allocations', 'cooking_wastage', 'cooking_portion_sizes'];

export function migrateCookingBatches(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cooking_products (
      id TEXT PRIMARY KEY REFERENCES menu_items(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cooking_batches (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
      name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 999999),
      unit_cost_paise INTEGER NOT NULL CHECK(unit_cost_paise >= 0),
      notes TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS cooking_batch_fifo ON cooking_batches(outlet_id, menu_item_id, created_at);
    CREATE TABLE IF NOT EXISTS cooking_allocations (
      batch_id TEXT NOT NULL REFERENCES cooking_batches(id),
      order_item_id TEXT NOT NULL REFERENCES order_items(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      PRIMARY KEY (batch_id, order_item_id)
    );
    CREATE INDEX IF NOT EXISTS cooking_allocation_order_line ON cooking_allocations(order_item_id);
    CREATE TABLE IF NOT EXISTS cooking_wastage (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      batch_id TEXT NOT NULL REFERENCES cooking_batches(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS cooking_wastage_batch ON cooking_wastage(batch_id);
    CREATE TABLE IF NOT EXISTS cooking_portion_sizes (
      id TEXT PRIMARY KEY REFERENCES menu_items(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      base_item_id TEXT REFERENCES menu_items(id),
      units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 1000),
      CHECK(base_item_id IS NULL OR base_item_id <> id)
    );
  `);
}

const counts = () => ({ prepared: 0, reserved: 0, sold: 0, available: 0, wastage: 0 });

export function createCookingBatches(ctx, domain) {
  const { db, fail, text, command, audit } = ctx;
  const batchQuery = `SELECT b.*, COALESCE(orders.reserved, 0) AS reserved,
    COALESCE(orders.sold, 0) AS sold, COALESCE(waste.quantity, 0) AS wastage
    FROM cooking_batches b
    LEFT JOIN (
      SELECT a.batch_id,
        SUM(CASE WHEN o.status = 'open' THEN a.quantity ELSE 0 END) AS reserved,
        SUM(CASE WHEN o.status = 'closed' AND o.payment_status = 'paid' THEN a.quantity ELSE 0 END) AS sold
      FROM cooking_allocations a
      JOIN order_items i ON i.id = a.order_item_id
      JOIN orders o ON o.id = i.order_id
      WHERE a.outlet_id = ?
      GROUP BY a.batch_id
    ) orders ON orders.batch_id = b.id
    LEFT JOIN (
      SELECT batch_id, SUM(quantity) AS quantity FROM cooking_wastage WHERE outlet_id = ? GROUP BY batch_id
    ) waste ON waste.batch_id = b.id
    WHERE b.outlet_id = ?`;

  function batchShape(row) {
    return {
      id: row.id, menuItemId: row.menu_item_id, name: row.name,
      prepared: row.quantity, reserved: row.reserved, sold: row.sold, wastage: row.wastage,
      available: row.quantity - row.reserved - row.sold - row.wastage,
      costPaise: row.quantity * row.unit_cost_paise, notes: row.notes, createdAt: row.created_at,
    };
  }

  function batchesFor(outletId, menuItemId = null) {
    const outletParams = [outletId, outletId, outletId];
    const filter = menuItemId ? ' AND b.menu_item_id = ?' : '';
    const params = menuItemId ? [...outletParams, menuItemId] : outletParams;
    return db.prepare(`${batchQuery}${filter} ORDER BY b.created_at, b.id`).all(...params).map(batchShape);
  }

  function recipeFor(menuItemId, outletId) {
    return db.prepare(`SELECT m.id AS materialId, m.name, m.unit, m.active,
      r.quantity_milli AS quantityMilli, m.unit_cost_paise AS unitCostPaise
      FROM recipes r JOIN materials m ON m.id = r.material_id
      WHERE r.menu_item_id = ? AND m.outlet_id = ? AND m.tracking_mode='automatic' ORDER BY m.name`)
      .all(menuItemId, outletId)
      .map((line) => ({ ...line, stockMilli: domain.stock(line.materialId) }));
  }

  function list(outletId) {
    const batches = batchesFor(outletId);
    const summary = counts();
    const productCounts = new Map();
    for (const batch of batches) {
      const totals = productCounts.get(batch.menuItemId) ?? counts();
      for (const key of Object.keys(summary)) {
        totals[key] += batch[key];
        summary[key] += batch[key];
      }
      productCounts.set(batch.menuItemId, totals);
    }
    const products = db.prepare(`SELECT m.id, m.name, COALESCE(p.enabled, 0) AS enabled
      FROM menu_items m LEFT JOIN cooking_products p ON p.id = m.id
      WHERE m.outlet_id = ? ORDER BY m.name`).all(outletId).map((item) => {
      const recipe = recipeFor(item.id, outletId);
      return {
        ...item, enabled: Boolean(item.enabled), recipe,
        canPrepare: recipe.length > 0 && recipe.every((line) => line.active),
        ...(productCounts.get(item.id) ?? counts()),
      };
    });
    const sizes = db.prepare(`SELECT id AS menuItemId, base_item_id AS baseItemId, units
      FROM cooking_portion_sizes WHERE outlet_id=? AND base_item_id IS NOT NULL`).all(outletId);
    return { summary, products, batches: batches.slice(-200).reverse(), sizes };
  }

  function setTracking(user, outlet, body) {
    return command(user, outlet.id, 'cooking.tracking', body, () => {
      const item = domain.scoped('menu_items', body.menuItemId, outlet.id);
      if (typeof body.enabled !== 'boolean') fail(400, 'Choose whether to track prepared portions.');
      if (body.enabled) {
        if (db.prepare('SELECT 1 FROM cooking_portion_sizes WHERE id=? AND base_item_id IS NOT NULL').get(item.id))
          fail(409, 'Remove the shared batch link before tracking this menu item separately.');
        const recipe = recipeFor(item.id, outlet.id);
        if (!recipe.length || recipe.some((line) => !line.active)) fail(409, 'Map an active ingredient recipe before tracking this dish.');
      } else if (batchesFor(outlet.id, item.id).some((batch) => batch.available > 0 || batch.reserved > 0)) {
        fail(409, 'Settle or cancel reserved orders and use or discard the remaining portions before turning off tracking.');
      }
      if (!body.enabled && db.prepare('SELECT 1 FROM cooking_portion_sizes WHERE outlet_id=? AND base_item_id=?').get(outlet.id,item.id))
        fail(409,'Remove the linked serving sizes before turning off tracking.');
      db.prepare(`INSERT INTO cooking_products (id, outlet_id, enabled, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at`)
        .run(item.id, outlet.id, Number(body.enabled), domain.now());
      audit(user, outlet.id, 'cooking.tracking_updated', item.id);
      return { product: { id: item.id, enabled: body.enabled } };
    });
  }

  function setPortionSize(user,outlet,body) {
    return command(user,outlet.id,'cooking.portion-size',body,()=>{
      const item = domain.scoped('menu_items',body.menuItemId,outlet.id);
      const base = body.baseItemId === null ? null : domain.scoped('menu_items',body.baseItemId,outlet.id);
      const units = base ? domain.integer(body.units,'batch units per item',1,1000) : 1;
      if (base && (base.id === item.id || !db.prepare('SELECT 1 FROM cooking_products WHERE id=? AND enabled=1').get(base.id)))
        fail(400,'Select a different dish with prepared batch tracking enabled.');
      if (base && db.prepare('SELECT 1 FROM cooking_products WHERE id=? AND enabled=1').get(item.id))
        fail(409,'Turn off separate batch tracking for this size before linking it.');
      db.prepare(`INSERT INTO cooking_portion_sizes (id,outlet_id,base_item_id,units) VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET base_item_id=excluded.base_item_id,units=excluded.units`).run(item.id,outlet.id,base?.id??null,units);
      audit(user,outlet.id,'cooking.portion_size_updated',item.id);
      return { size:{menuItemId:item.id,baseItemId:base?.id??null,units} };
    });
  }

  function prepareBatch(user, outlet, body) {
    return command(user, outlet.id, 'cooking.prepare', body, () => {
      const item = domain.scoped('menu_items', body.menuItemId, outlet.id);
      const quantity = domain.integer(body.quantity, 'portion quantity', 1, 999999);
      const notes = text(body.notes ?? '', 'batch notes', 500, true);
      if (!db.prepare('SELECT 1 FROM cooking_products WHERE id = ? AND outlet_id = ? AND enabled = 1').get(item.id, outlet.id)) {
        fail(409, 'Enable prepared-portion tracking for this dish first.');
      }
      const recipe = recipeFor(item.id, outlet.id);
      if (!recipe.length || recipe.some((line) => !line.active)) fail(409, 'Map an active ingredient recipe before preparing a batch.');
      const ingredients = recipe.map((line) => {
        const usage = domain.integer(line.quantityMilli * quantity, 'ingredient quantity', 1);
        const unitCost = Math.round(line.quantityMilli * line.unitCostPaise / 1000);
        if (line.stockMilli < usage) fail(409, `Insufficient ${line.name} stock to prepare ${quantity} portions.`);
        return { ...line, usage, unitCost };
      });
      const id = randomUUID();
      const unitCost = ingredients.reduce((sum, line) => sum + line.unitCost, 0);
      domain.money(unitCost * quantity, 'batch cost');
      db.prepare(`INSERT INTO cooking_batches (id, outlet_id, menu_item_id, name, quantity, unit_cost_paise, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, outlet.id, item.id, item.name, quantity, unitCost, notes, domain.now());
      for (const line of ingredients) {
        domain.movement(outlet.id, line.materialId, 'cooking', -line.usage, line.unitCost * quantity, `Prepared ${quantity} × ${item.name}`, null, id);
      }
      audit(user, outlet.id, 'cooking.batch_prepared', id);
      return { batch: batchesFor(outlet.id, item.id).find((batch) => batch.id === id) };
    });
  }

  function recordWaste(user, outlet, batchId, body) {
    return command(user, outlet.id, `cooking.waste.${batchId}`, body, () => {
      const row = domain.scoped('cooking_batches', batchId, outlet.id);
      const batch = batchesFor(outlet.id, row.menu_item_id).find((item) => item.id === row.id);
      const quantity = domain.integer(body.quantity, 'wastage quantity', 1, 999999);
      const reason = text(body.reason, 'wastage reason', 500);
      if (quantity > batch.available) fail(409, `Only ${batch.available} unreserved portions can be discarded.`);
      const id = randomUUID();
      db.prepare(`INSERT INTO cooking_wastage (id, outlet_id, batch_id, quantity, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(id, outlet.id, batch.id, quantity, reason, domain.now());
      audit(user, outlet.id, 'cooking.wastage_recorded', id);
      return { wastage: { id, batchId: batch.id, quantity, reason } };
    });
  }

  function availablePortions(outletId) {
    const unitsByProduct = new Map();
    for (const batch of batchesFor(outletId)) {
      if (batch.available > 0) {
        unitsByProduct.set(batch.menuItemId,(unitsByProduct.get(batch.menuItemId)??0)+batch.available);
      }
    }
    const enabled=db.prepare('SELECT id FROM cooking_products WHERE outlet_id=? AND enabled=1').all(outletId);
    const sizes=db.prepare('SELECT id,base_item_id,units FROM cooking_portion_sizes WHERE outlet_id=? AND base_item_id IS NOT NULL').all(outletId);
    return new Map([
      ...enabled.map(({id})=>[id,unitsByProduct.get(id)??0]),
      ...sizes.map(({id,base_item_id,units})=>[id,Math.floor((unitsByProduct.get(base_item_id)??0)/units)]),
    ]);
  }

  function reserve(order, orderItemId, item, quantity) {
    const size = db.prepare('SELECT base_item_id,units FROM cooking_portion_sizes WHERE id=? AND outlet_id=? AND base_item_id IS NOT NULL').get(item.id,order.outlet_id);
    const baseId = size?.base_item_id ?? item.id;
    if (!size && !db.prepare('SELECT 1 FROM cooking_products WHERE id = ? AND outlet_id = ? AND enabled = 1').get(baseId, order.outlet_id)) return;
    const units = size?.units ?? 1;
    const required = quantity * units;
    const batches = batchesFor(order.outlet_id, baseId).filter((batch) => batch.available > 0);
    const available = batches.reduce((sum, batch) => sum + batch.available, 0);
    if (available < required) fail(409, `Only ${Math.floor(available / units)} prepared ${size ? 'servings' : 'portions'} of ${item.name} are available. Record a cooking batch or reduce the quantity.`);
    const insert = db.prepare('INSERT INTO cooking_allocations (batch_id, order_item_id, outlet_id, quantity) VALUES (?, ?, ?, ?)');
    let remaining = required;
    for (const batch of batches) {
      const reserved = Math.min(remaining, batch.available);
      insert.run(batch.id, orderItemId, order.outlet_id, reserved);
      remaining -= reserved;
      if (!remaining) break;
    }
  }

  function handle({ method, path, body, user, outlet }) {
    if (path === '/api/inventory/cooking' && method === 'GET') return list(outlet.id);
    if (method !== 'POST') return;
    if (path === '/api/inventory/cooking/products') return setTracking(user, outlet, body);
    if (path === '/api/inventory/cooking/portion-sizes') return setPortionSize(user,outlet,body);
    if (path === '/api/inventory/cooking/batches') return prepareBatch(user, outlet, body);
    const waste = path.match(/^\/api\/inventory\/cooking\/batches\/([^/]+)\/waste$/);
    if (waste) return recordWaste(user, outlet, waste[1], body);
  }

  return { handle, reserve, availablePortions };
}
