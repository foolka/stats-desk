const { test } = require("node:test"),
	assert = require("node:assert/strict"),
	fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path");
const { Store } = require("../core/store.cjs"),
	{ Engine } = require("../core/engine.cjs"),
	{ Overlay } = require("../core/overlay.cjs"),
	{ timeline } = require("../overlay/timeline.js");
test("overlay timing exactly follows three-card cadence and pause", () => {
	assert.equal(timeline(0, 9).shown, 1);
	assert.equal(timeline(2999, 9).shown, 1);
	assert.equal(timeline(3000, 9).shown, 2);
	assert.equal(timeline(6000, 9).shown, 3);
	assert.equal(timeline(10999, 9).leaving, false);
	assert.equal(timeline(11000, 9).leaving, true);
	assert.equal(timeline(11500, 9).visible, false);
	assert.equal(timeline(16499, 9).visible, false);
	assert.equal(timeline(16500, 9).page, 1);
	assert.equal(timeline(49500, 9).page, 0);
});
test("single and partial pages never create invalid page indices", () => {
	assert.equal(timeline(16500, 1).page, 0);
	assert.equal(timeline(16500, 4).page, 1);
	assert.equal(timeline(33000, 4).page, 0);
});
test("OBS endpoint authorizes reads, reloads old JS and excludes previews from heartbeat", async (t) => {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-overlay-"))),
		store = new Store(root),
		engine = new Engine(store),
		overlay = new Overlay({ store, engine, port: 0 });
	await overlay.start();
	t.after(async () => {
		await overlay.close();
		store.close();
		fs.rmSync(root, { recursive: true, force: true });
	});
	const base = overlay.url().split("/overlay")[0],
		headers = { Authorization: "Bearer " + store.meta("overlayKey") };
	assert.equal((await fetch(base + "/state?client=test&build=x")).status, 403);
	assert.equal((await fetch(base + "/state?client=test&build=x", { method: "POST", headers })).status, 403);
	const old = await (await fetch(base + "/state?client=test&build=old", { headers })).json();
	assert.equal(old.reload, true);
	assert.equal(old.output, undefined);
	await fetch(`${base}/state?client=preview&build=${overlay.build}&preview=1`, { headers });
	assert.equal(overlay.view().obsClients, 0);
	overlay.show({});
	const live = await (await fetch(`${base}/state?client=test&build=${overlay.build}`, { headers })).json();
	assert.equal(overlay.view().obsClients, 1);
	assert.equal(live.output.cards.length, 9);
	assert.equal(live.output.settings, undefined);
	const before = live.output.id;
	assert.equal(
		(await (await fetch(`${base}/state?client=test&build=${overlay.build}`, { headers })).json()).output.id,
		before,
	);
	overlay.hide();
	assert.equal(overlay.output, null);
});
