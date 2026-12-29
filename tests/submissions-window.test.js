import { test } from "node:test";
import assert from "node:assert/strict";

const { default: prisma } = await import("../src/config/prisma.js");
const win = await import("../src/lib/submissionsWindow.js");

const withSetting = async (value, fn) => {
  const original = prisma.systemSetting.findUnique;
  prisma.systemSetting.findUnique = async () => (value === undefined ? null : { setting_value: value });
  win.resetSubmissionsWindowCache();
  try { await fn(); } finally { prisma.systemSetting.findUnique = original; win.resetSubmissionsWindowCache(); }
};

const run = async () => {
  let status = 200, body = null, nextCalled = false;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await win.requireSubmissionsOpen({}, res, () => { nextCalled = true; });
  return { status, body, nextCalled };
};

test("missing setting means closed", async () => {
  await withSetting(undefined, async () => {
    const r = await run();
    assert.equal(r.nextCalled, false);
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "SUBMISSIONS_CLOSED");
  });
});

test("false means closed, true means open", async () => {
  await withSetting(false, async () => assert.equal((await run()).status, 403));
  await withSetting(true, async () => assert.equal((await run()).nextCalled, true));
  await withSetting({ open: true }, async () => assert.equal((await run()).nextCalled, true));
});

test("a database error keeps submissions closed", async () => {
  const original = prisma.systemSetting.findUnique;
  prisma.systemSetting.findUnique = async () => { throw new Error("db down"); };
  win.resetSubmissionsWindowCache();
  try { assert.equal(await win.isSubmissionsOpen(), false); }
  finally { prisma.systemSetting.findUnique = original; win.resetSubmissionsWindowCache(); }
});
