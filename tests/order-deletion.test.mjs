import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { denied, fixture, ok } from './service-fixture.mjs';

test('order deletion requires a grant, releases the table and retains the reason in bill history', async t => {
  const f = await fixture(t);
  const { tables, menu } = ok(await f.get('/api/bootstrap'));
  const table = tables.find(row => row.status === 'available');
  const item = menu.find(row => row.available);
  const create = async () => ok(await f.write('/api/orders', {
    orderType: 'dine-in', tableId: table.id, items: [{ menuItemId: item.id, quantity: 1 }],
  })).order;
  const order = await create();
  const { session: cashier } = await f.staff();
  const { session: reviewer } = await f.staff({ permissions: { order_delete: { read: true, write: true } } });
  const remove = `/api/orders/${order.id}/delete`;
  const request = { revision: order.revision, reason: 'Duplicate entry at the counter', commandId: randomUUID() };
  denied(await f.write(remove, request, cashier), 403);
  denied(await f.write(remove, { ...request, revision: order.revision + 1 }, reviewer), 409);
  denied(await f.write(remove, { ...request, outletId: f.otherOutletId }, f.owner), 404);
  const removed = ok(await f.write(remove, request, reviewer)).order;
  assert.equal(removed.status, 'cancelled');
  assert.ok(removed.deletedAt);
  assert.equal(removed.historyEvents.at(-1).reason, request.reason);
  assert.equal(removed.historyEvents.at(-1).actor.id, reviewer.user.id);
  assert.deepEqual(ok(await f.write(remove, request, reviewer)).order, removed);
  assert.equal(ok(await f.get('/api/bootstrap')).tables.find(row => row.id === table.id).status, 'available');
  const next = await create();
  const paid = ok(await f.write(`/api/orders/${next.id}/pay`, { method: 'cash' })).order;
  denied(await f.write(`/api/orders/${paid.id}/delete`, { revision: paid.revision, reason: 'Cannot delete a paid order' }), 409);
});
