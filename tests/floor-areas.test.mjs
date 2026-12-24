import test from "node:test";
import assert from "node:assert/strict";
import {fixture, ok, denied} from "./service-fixture.mjs";

test("floor areas persist before table assignment and renames or removal preserve tables", async t => {
  const f = await fixture(t);
  const list = async () => ok(await f.get("/api/tables"));
  const mutate = (method, body) => f.write("/api/table-areas", body, f.owner, method);
  const legacy = ok(await f.write("/api/tables", {name: "Legacy table", area: "Private"})).table;
  assert.ok((await list()).areas.includes("Private"));
  denied(await mutate("POST", {name: " private "}), 409);
  ok(await mutate("POST", {name: "Terrace"}));
  assert.ok((await list()).areas.includes("Terrace"));
  const table = ok(await f.write("/api/tables", {name: "Window table", areaChoice: "Terrace"})).table;
  ok(await mutate("PATCH", {currentName: "Terrace", name: "Courtyard"}));
  assert.equal((await list()).tables.find(row => row.id === table.id).area, "Courtyard");
  denied(await mutate("DELETE", {currentName: "Courtyard"}), 409);
  ok(await mutate("DELETE", {currentName: "Courtyard", replacement: "Private"}));
  const floor = await list();
  assert.ok(!floor.areas.includes("Courtyard"));
  assert.equal(floor.tables.find(row => row.id === table.id).area, "Private");
  assert.equal(floor.tables.find(row => row.id === legacy.id).area, "Private");
  denied(await f.write("/api/tables", {name: "Stale form", areaChoice: "Courtyard"}), 409);
  assert.ok(!ok(await f.get("/api/tables", f.owner, {outletId: f.otherOutletId})).areas.includes("Private"));
});
