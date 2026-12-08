const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { settings } = require("../core/model.cjs");

test("VIP capacity is manual and nullable, preserving zero", () => {
	for (const value of [undefined, null, "", "  ", -1, 1.5, "bad", 1001]) assert.equal(settings({ vipCapacity: value }).vipCapacity, null);
	for (const value of [0, 80, "100"]) assert.equal(settings({ vipCapacity: value }).vipCapacity, Number(value));
});

test("VIP count uses all active VIPs, survives restart and follows role changes", (t) => {
	const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-vip-")));
	let store = new Store(folder);
	t.after(() => { store.close(); fs.rmSync(folder, { recursive: true, force: true }); });
	let engine = new Engine(store, { now: () => 100000000 });
	engine.bind({ id: "1", login: "owner" });
	assert.deepEqual(engine.report().vipSlots, { used: 0, capacity: null, checkedAt: null });
	const users = [{ id: "2", login: "alice", name: "Alice" }, { id: "3", login: "bob", name: "Bob" }];
	engine.syncRoles("vip", users, 99900000);
	store.saveSettings({ vipCapacity: 100 });
	assert.deepEqual(engine.report({ from: "2000-01-01", to: "2000-01-01" }).vipSlots, { used: 2, capacity: 100, checkedAt: 99900000 });
	engine.role("2", "vip", false, 100000000, "app");
	engine.role("2", "moderator", true, 100000000, "app");
	assert.equal(engine.report().vipSlots.used, 1);
	store.close(); store = new Store(folder); engine = new Engine(store);
	assert.equal(engine.report().vipSlots.used, 1);
	assert.equal(engine.report().vipSlots.capacity, 100);
	engine.syncRoles("vip", [], 100000001);
	assert.equal(engine.report().vipSlots.used, 0);
	assert.equal(engine.report().vipSlots.checkedAt, 100000001);
	store.saveSettings({ vipCapacity: null });
	assert.equal(engine.report().vipSlots.capacity, null);
});
