import assert from "node:assert/strict";
import test from "node:test";
import { clearCatalogCache, getCachedCatalog } from "../src/services/catalogCache.js";

test("returns a fresh cached value without calling the loader again", async () => {
  clearCatalogCache();
  let calls = 0;
  const loader = async () => ({ id: ++calls });
  assert.deepEqual(await getCachedCatalog("profiles", loader), { id: 1 });
  assert.deepEqual(await getCachedCatalog("profiles", loader), { id: 1 });
  assert.equal(calls, 1);
});

test("force refresh bypasses the cached value", async () => {
  clearCatalogCache();
  let calls = 0;
  const loader = async () => ++calls;
  assert.equal(await getCachedCatalog("force", loader), 1);
  assert.equal(await getCachedCatalog("force", loader, { forceRefresh: true }), 2);
  assert.equal(await getCachedCatalog("force", loader), 2);
});

test("deduplicates concurrent requests", async () => {
  clearCatalogCache();
  let calls = 0;
  let resolve;
  const loader = () => {
    calls++;
    return new Promise((done) => { resolve = done; });
  };
  const first = getCachedCatalog("concurrent", loader);
  const second = getCachedCatalog("concurrent", loader);
  await Promise.resolve();
  resolve(["loaded"]);
  assert.deepEqual(await Promise.all([first, second]), [["loaded"], ["loaded"]]);
  assert.equal(calls, 1);
});

test("keeps stale data after a failed refresh and retries on the next call", async () => {
  clearCatalogCache();
  let calls = 0;
  const initial = await getCachedCatalog("stale", async () => {
    calls++;
    return ["old"];
  }, { ttlMs: 0 });
  assert.deepEqual(initial, ["old"]);
  await assert.rejects(
    getCachedCatalog("stale", async () => {
      calls++;
      throw new Error("offline");
    }, { forceRefresh: true }),
    /offline/,
  );
  assert.deepEqual(
    await getCachedCatalog("stale", async () => {
      calls++;
      return ["new"];
    }),
    ["new"],
  );
  assert.equal(calls, 3);
});

test("keeps cache entries isolated by caller-provided session keys", async () => {
  clearCatalogCache();
  assert.equal(await getCachedCatalog("profiles:user-a", async () => "A"), "A");
  assert.equal(await getCachedCatalog("profiles:user-b", async () => "B"), "B");
});

test("invalidates only entries matching the requested prefix", async () => {
  clearCatalogCache();
  let callsA = 0;
  let callsB = 0;
  await getCachedCatalog("paspartu:user-a:5160", async () => ++callsA);
  await getCachedCatalog("paspartu:user-b:5160", async () => ++callsB);
  clearCatalogCache("paspartu:user-a:");
  assert.equal(await getCachedCatalog("paspartu:user-a:5160", async () => ++callsA), 2);
  assert.equal(await getCachedCatalog("paspartu:user-b:5160", async () => ++callsB), 1);
});
