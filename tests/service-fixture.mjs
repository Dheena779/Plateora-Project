import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../server/app.mjs";

const localDay = (value) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
export const day = (offset) => localDay(Date.now() + offset * 86400000);
export const ok = (response) => {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
};
export const denied = (response, status) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(typeof response.body.error, "string");
};

export async function fixture(t, dbPath = ":memory:", options = {}) {
  const app = createApp({ ...options, dbPath });
  t.after(() => app.close());
  const request = (method, path, body, session) =>
    new Promise((resolve, reject) => {
      const req = Readable.from(
        body === undefined ? [] : [Buffer.from(JSON.stringify(body))],
      );
      Object.assign(req, {
        method,
        url: path,
        headers: {
          host: "127.0.0.1:4173",
          "content-type": "application/json",
          ...(session?.deviceToken ? {"x-plateora-device": session.deviceToken} : {}),
          ...(session
            ? { cookie: session.cookie, "x-csrf-token": session.csrfToken }
            : {}),
        },
        socket: { remoteAddress: "127.0.0.1" },
      });
      const res = {
        headers: {},
        headersSent: false,
        status: 200,
        setHeader(name, value) {
          this.headers[name.toLowerCase()] = value;
        },
        writeHead(status, headers) {
          this.status = status;
          this.headersSent = true;
          for (const [name, value] of Object.entries(headers))
            this.setHeader(name, value);
        },
        end(data) {
          try {
            resolve({
              status: this.status,
              headers: this.headers,
              body: JSON.parse(String(data)),
            });
          } catch (error) {
            reject(error);
          }
        },
      };
      app.server.emit("request", req, res);
    });
  const login = async (email = "owner@plateora.local", password = "Plateora123!") => {
    const response = await request("POST", "/api/login", { email, password });
    return {
      ...ok(response),
      cookie: response.headers["set-cookie"].split(";")[0],
    };
  };
  const owner = await login(),
    outletId = owner.outlets[0].id,
    otherOutletId = owner.outlets[1].id;
  const get = (path, session = owner, params = {}) =>
    request(
      "GET",
      `${path}?${new URLSearchParams({ outletId, ...params })}`,
      undefined,
      session,
    );
  const write = (path, values = {}, session = owner, method = "POST") =>
    request(
      method,
      path,
      { outletId, commandId: randomUUID(), ...values },
      session,
    );
  const staff = async (values = {}) => {
    const email = `${randomUUID()}@plateora.local`,
      password = "Attendance123!";
    const user = ok(
      await write("/api/staff", {
        name: "Synthetic worker",
        email,
        password,
        role: "cashier",
        outletIds: [outletId],
        permissions: {},
        createEmployee: false,
        ...values,
      }),
    ).user;
    return { user, session: await login(email, password) };
  };
  const employee = async (values = {}) =>
    ok(
      await write("/api/team/employees", {
        name: "Synthetic employee",
        department: "Kitchen",
        jobTitle: "Chef",
        monthlySalaryPaise: 4567890,
        active: true,
        ...values,
      }),
    ).employee;
  const link = (employeeId, userId, session = owner) =>
    write(`/api/team/employees/${employeeId}`, { userId }, session, "PATCH");
  const clock = (
    action,
    session,
    values = {},
    path = "/api/team/me/attendance",
  ) => write(path, { action, ...values }, session);
  return {
    app,
    owner,
    outletId,
    otherOutletId,
    get,
    write,
    staff,
    employee,
    link,
    clock,
    login,
  };
}

