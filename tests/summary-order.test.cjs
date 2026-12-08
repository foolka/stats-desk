const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { settings, BLOCKS } = require("../core/model.cjs");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");

test("legacy selection keeps all remaining checkboxes and the original default order", () => {
	const s = settings({ blocks: ["messages", "raidsOut", "gifts"], opacity: 0 });
	assert.deepEqual(s.blocks, ["messages", "gifts"]);
	assert.deepEqual(s.blockOrder, BLOCKS);
	assert.equal(s.opacity, 0);
	assert.deepEqual(settings({ blocks: [] }).blocks, []);
});
test("order rejects unknown and duplicate keys, appends missing blocks, and never enables them", () => {
	const s = settings({ blocks: ["words"], blockOrder: ["gifts", "gifts", "raidsOut", "<img>", "words", null] });
	assert.deepEqual(s.blockOrder.slice(0, 2), ["gifts", "words"]);
	assert.equal(s.blockOrder.length, BLOCKS.length);
	assert.equal(new Set(s.blockOrder).size, BLOCKS.length);
	assert.deepEqual(s.blocks, ["words"]);
	assert.deepEqual(settings({ blockOrder: "gifts" }).blockOrder, BLOCKS);
});
test("custom order survives reopen and unrelated saves while hidden block positions remain", (t) => {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-summary-")));
	let store = new Store(root);
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	const order = [...BLOCKS].reverse();
	store.saveSettings({ blockOrder: order, blocks: ["messages", "gifts"], accent: "#abcdef" });
	store.close();
	store = new Store(root);
	store.saveSettings({ streaks: { scale: 50 } });
	assert.deepEqual(store.settings().blockOrder, order);
	assert.equal(store.settings().accent, "#abcdef");
	const engine = new Engine(store);
	store.user({ id: "viewer", login: "viewer", name: "Viewer" }, 1000);
	store.addCount("", "viewer", "gifts", 1);
	assert.deepEqual(engine.overlayCards({}).map((c) => c.key), ["gifts", "messages"]);
	store.saveSettings({ blocks: ["messages", "gifts", "words"] });
	assert.deepEqual(engine.overlayCards({}).map((c) => c.key), ["gifts", "words", "messages"]);
});
