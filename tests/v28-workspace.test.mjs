import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, ok, denied, day } from "./service-fixture.mjs";
import { questionPlan, businessAnswer } from "../server/business-questions.mjs";
import {
  exportTenant,
  applyTenantSnapshot,
} from "../server/tenant-snapshot.mjs";

test("shared task membership permits assigned collaborators and keeps unrelated employees outside", async (t) => {
  const f = await fixture(t),
    one = await f.employee({ name: "Assigned one" }),
    two = await f.employee({ name: "Assigned two" }),
    worker = await f.staff({ role: "chef" });
  ok(await f.link(two.id, worker.user.id));
  const task = ok(
    await f.write("/api/tasks/workspace/tasks", {
      title: "Joint opening",
      assigneeIds: [one.id, two.id],
      checklist: [],
    }),
  ).task;
  assert.deepEqual(new Set(task.assigneeIds), new Set([one.id, two.id]));
  assert.equal(
    ok(await f.get("/api/tasks/workspace", worker.session)).tasks[0].id,
    task.id,
  );
  ok(
    await f.write(
      `/api/tasks/workspace/tasks/${task.id}/status`,
      { revision: task.revision, status: "in_progress" },
      worker.session,
    ),
  );
  denied(
    await f.write("/api/tasks/workspace/tasks", {
      title: "Invalid step",
      checklist: [null],
    }),
    400,
  );
});

test("business questions resolve India business periods and supported intents without remote AI", () => {
  assert.deepEqual(
    questionPlan("profit last month", "2026-01-01").from,
    "2025-12-01",
  );
  assert.equal(
    questionPlan("profit last month", "2026-01-01").to,
    "2025-12-31",
  );
  assert.equal(
    questionPlan("sales last week", "2026-12-07").from,
    "2026-11-30",
  );
  assert.equal(
    questionPlan("compare sales this month with last month", "2026-12-11").from,
    "2026-12-01",
  );
  assert.equal(
    questionPlan("retention this month", "2026-12-11").intent,
    "customers",
  );
  assert.equal(
    questionPlan("sales from 2026-10-01 to 2026-10-22", "2026-12-11").to,
    "2026-10-22",
  );
  assert.ok(questionPlan("delete all records", "2026-12-11").error);
  assert.ok(questionPlan("x".repeat(501), "2026-12-11").error);
  const answer = businessAnswer(
    { intent: "profit" },
    {
      summary: {
        operatingProfitPaise: 125,
        netSalesPaise: 200,
        cogsPaise: 50,
        expensesPaise: 25,
      },
      from: "2026-01-01",
      to: "2026-01-01",
      costBasis: { note: "Incomplete costs" },
      generatedAt: "now",
    },
  );
  assert.equal(answer.metrics[0].value, 125);
  assert.match(answer.text, /estimate/);
});

test('local insights reconcile non-zero sales, expenses, taxes and cash without exposing other outlets',async t=>{
  const f=await fixture(t);ok(await f.write('/api/operations/cash/open',{openingPaise:10000}));
  const item=ok(await f.write('/api/menu',{name:'Report fixture dish',category:'Meals',pricePaise:20000,vegetarian:true,preparationMode:'counter'})).item;
  const order=ok(await f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]})).order;
  ok(await f.write(`/api/orders/${order.id}/pay`,{method:'cash',revision:order.revision,expectedTotalPaise:order.totalPaise}));
  ok(await f.write('/api/expenses',{date:day(0),category:'Utilities',description:'Recorded utility cost',amountPaise:3000,taxPaise:0,paidPaise:3000}));
  const report=ok(await f.get('/api/analytics',f.owner,{from:day(0),to:day(0)}));assert.equal(report.summary.netSalesPaise,20000);assert.equal(report.summary.operatingProfitPaise,17000);
  const answer=ok(await f.get('/api/business-insights',f.owner,{question:'profit and tax today'}));assert.equal(answer.sections[0].metrics[0].value,17000);assert.equal(answer.sections[1].metrics[0].value,order.taxPaise);
  const cash=ok(await f.get('/api/operations')).session;assert.equal(cash.receiptsPaise,order.totalPaise);assert.equal(cash.expectedPaise,10000+order.totalPaise);assert.equal(cash.withdrawalsPaise,0,'An expense is not silently deducted from drawer cash');
});
test("insights reuse reports, do not invent customers, validate dates and scope employee access", async (t) => {
  const f = await fixture(t);
  const report = ok(
    await f.get(
      "/api/analytics",
      { ...f.owner },
      { from: day(-10), to: day(0) },
    ),
  );
  const answer = ok(
    await f.get("/api/business-insights", f.owner, {
      question: "profit",
      from: day(-10),
      to: day(0),
    }),
  );
  assert.equal(answer.mode, "local");
  assert.equal(answer.metrics[0].value, report.summary.operatingProfitPaise);
  assert.match(
    ok(
      await f.get("/api/business-insights", f.owner, {
        question: "customer retention",
      }),
    ).text,
    /cannot/,
  );
  assert.equal(
    ok(
      await f.get("/api/business-insights", f.owner, {
        question: "change my password",
      }),
    ).supported,
    false,
  );
  denied(
    await f.get("/api/business-insights", f.owner, {
      question: "sales 2026-02-30 to 2026-03-02",
    }),
    400,
  );
  const chef = await f.staff({ role: "chef" });
  denied(
    await f.get("/api/business-insights", chef.session, {
      question: "sales today",
    }),
    403,
  );
  const cashier = await f.staff();
  denied(
    await f.get("/api/business-insights", cashier.session, {
      question: "sales",
      outletId: f.otherOutletId,
    }),
    403,
  );
  assert.ok(report.costBasis.estimated);
  assert.ok(report.services);
  assert.equal(report.customerBasis.available, false);
});
test("task project, checklist, proof, review and reopen form an attributed, revision checked flow", async (t) => {
  const f = await fixture(t),
    e = await f.employee(),
    chef = await f.staff({ role: "chef" });
  ok(await f.link(e.id, chef.user.id));
  const project = ok(
    await f.write("/api/tasks/workspace/projects", {
      name: "Kitchen checks",
      category: "Kitchen operations",
      ownerId: e.id,
      tags: ["daily"],
    }),
  ).project;
  let task = ok(
    await f.write("/api/tasks/workspace/tasks", {
      title: "Clean kitchen",
      projectId: project.id,
      assigneeId: e.id,
      department: "Kitchen",
      checklist: [
        {
          id: "surface",
          label: "Clean surface",
          required: true,
          proofRequired: true,
        },
      ],
    }),
  ).task;
  const id = task.id,
    path = `/api/tasks/workspace/tasks/${id}`;
  const change = async (op, body, session = chef.session) => {
    const result = await f.write(
      path + "/" + op,
      { revision: task.revision, ...body },
      session,
    );
    if (result.status === 200) task = result.body.task;
    return result;
  };
  ok(await change("status", { status: "in_progress" }));
  denied(await change("status", { status: "done" }), 409);
  ok(await change("checklist", { stepId: "surface", done: true }));
  denied(await change("status", { status: "done" }), 409);
  denied(
    await change("proof", {
      stepId: "surface",
      mimeType: "image/svg+xml",
      imageBase64: Buffer.from("<svg/>").toString("base64"),
    }),
    415,
  );
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1EAAAAASUVORK5CYII=";
  ok(
    await change("proof", {
      stepId: "surface",
      mimeType: "image/png",
      imageBase64: png,
    }),
  );
  ok(await change("comment", { message: "Surface cleaned." }));
  ok(await change("status", { status: "done" }));
  denied(await change("status", { status: "verified" }), 403);
  ok(await change("status", { status: "verified" }, f.owner));
  ok(
    await change(
      "status",
      { status: "assigned", reason: "Please repeat cleaning" },
      f.owner,
    ),
  );
  ok(await change("status", { status: "in_progress" }));
  ok(await change("checklist", { stepId: "surface", done: true }));
  denied(await change("status", { status: "done" }), 409);
  ok(
    await change("proof", {
      stepId: "surface",
      mimeType: "image/png",
      imageBase64: png,
    }),
  );
  ok(await change("status", { status: "done" }));
  denied(
    await f.write(
      path + "/comment",
      { revision: 1, message: "stale" },
      chef.session,
    ),
    409,
  );
  const detail = ok(await f.get(path, chef.session));
  assert.equal(detail.events.filter((e) => e.kind === "proof").length, 2);
  assert.ok(detail.events.every((e) => e.actorName));
  denied(
    await f.write(
      "/api/tasks/workspace/projects",
      { name: "Forbidden" },
      chef.session,
    ),
    403,
  );
  const other = await f.staff({ role: "chef" });
  denied(await f.get(path, other.session), 403);
  denied(
    await f.write(
      "/api/tasks/" + id,
      { status: "done" },
      chef.session,
      "PATCH",
    ),
    409,
  );
  denied(await f.get(path, f.owner, { outletId: f.otherOutletId }), 404);
});
test("repeating tasks generate once per occurrence, validate outlet references and participate in backup", async (t) => {
  const f = await fixture(t),
    employee = await f.employee();
  const body = {
    title: "Daily opening",
    department: "Service",
    assigneeId: employee.id,
    frequency: "daily",
    from: day(0),
    to: day(2),
    checklist: [{ label: "Open counter" }],
  };
  ok(await f.write("/api/tasks/workspace/schedules", body));
  const commandId = randomUUID(),
    run = { from: day(0), to: day(2), commandId };
  assert.equal(
    ok(await f.write("/api/tasks/workspace/generate", run)).generated,
    3,
  );
  assert.equal(
    ok(await f.write("/api/tasks/workspace/generate", run)).generated,
    3,
  );
  assert.equal(
    ok(
      await f.write("/api/tasks/workspace/generate", {
        from: day(0),
        to: day(2),
      }),
    ).generated,
    0,
  );
  assert.equal(ok(await f.get("/api/tasks/workspace")).tasks.length, 3);
  const before = exportTenant(
    f.app.db,
    f.owner.user.businessId ||
      f.app.db
        .prepare("SELECT business_id FROM users WHERE id=?")
        .get(f.owner.user.id).business_id,
  );
  assert.equal(before.tables.task_details.length, 3);
  assert.equal(before.tables.task_schedules.length, 1);
  assert.equal(
    applyTenantSnapshot(f.app.db, before, { businessId: before.businessId }).ok,
    true,
  );
  denied(
    await f.write("/api/tasks/workspace/tasks", {
      title: "Outside project",
      projectId: "not-real",
      checklist: [],
    }),
    404,
  );
});
test("cash drawer has exact arithmetic, stale-close protection, role checks and idempotent movements", async (t) => {
  const f = await fixture(t);
  const opened = ok(
    await f.write("/api/operations/cash/open", { openingPaise: 20000 }),
  ).session;
  assert.equal(opened.expectedPaise, 20000);
  denied(
    await f.write("/api/operations/cash/open", { openingPaise: 100 }),
    409,
  );
  const commandId = randomUUID(),
    movement = {
      sessionId: opened.id,
      kind: "topup",
      amountPaise: 1000,
      reason: "Change float",
      commandId,
    };
  ok(await f.write("/api/operations/cash/movement", movement));
  ok(await f.write("/api/operations/cash/movement", movement));
  ok(
    await f.write("/api/operations/cash/movement", {
      sessionId: opened.id,
      kind: "withdrawal",
      amountPaise: 250,
      reason: "Counter supplies",
    }),
  );
  const current = ok(await f.get("/api/operations")).session;
  assert.equal(current.expectedPaise, 20750);
  assert.equal(current.movements.length, 2);
  denied(
    await f.write("/api/operations/cash/close", {
      sessionId: opened.id,
      countedPaise: 20750,
      expectedPaise: 20000,
      receiptIds: [],
      movementCount: 0,
    }),
    409,
  );
  const closed = ok(
    await f.write("/api/operations/cash/close", {
      sessionId: opened.id,
      countedPaise: 20700,
      expectedPaise: 20750,
      receiptIds: [],
      movementCount: 2,
    }),
  );
  assert.equal(closed.variancePaise, -50);
  assert.equal(ok(await f.get("/api/operations")).history.length, 1);
  const waiter = await f.staff({ role: "waiter" });
  denied(
    await f.write(
      "/api/operations/cash/open",
      { openingPaise: 0 },
      waiter.session,
    ),
    403,
  );
});
