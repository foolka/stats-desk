const { test } = require("node:test"),
	assert = require("node:assert/strict"),
	fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path");
const { Store } = require("../core/store.cjs"),
	{ Engine } = require("../core/engine.cjs"),
	{ Overlay } = require("../core/overlay.cjs"),
	{ timeline } = require("../overlay/timeline.js");
test("overlay holds the fully revealed trio for five seconds and has no blank page pause", () => {
	assert.equal(timeline(0, 9).shown, 1);
	assert.equal(timeline(2999, 9).shown, 1);
	assert.equal(timeline(3000, 9).shown, 2);
	assert.equal(timeline(6000, 9).shown, 3);
	assert.equal(timeline(11699, 9).leaving, false);
	assert.equal(timeline(11700, 9).leaving, true);
	assert.equal(timeline(12049, 9).visible, true);
	assert.equal(timeline(12050, 9).page, 1);
	assert.equal(timeline(12050, 9).shown, 1);
	assert.equal(timeline(36149, 9).finale, false);
	assert.equal(timeline(36150, 9).finale, true);
	assert.equal(timeline(9999999, 9).finale, true);
});
test("one and two-card pages hold only their actual cards before the finale", () => {
	assert.equal(timeline(-1, 1).shown, 1);
	assert.equal(timeline(5699, 1).leaving, false);
	assert.equal(timeline(5700, 1).leaving, true);
	assert.equal(timeline(6050, 1).finale, true);
	assert.equal(timeline(9049, 2).shown, 2);
	assert.equal(timeline(9050, 2).finale, true);
	assert.equal(timeline(12050, 4).page, 1);
	assert.equal(timeline(18100, 4).finale, true);
	assert.equal(timeline(21100, 5).finale, true);
	assert.equal(timeline(0, 0).finale, true);
});
test("every millisecond of all supported summaries has a group or a finale", () => {
	for (let count = 1; count <= 8; count++) {
		let last = 0;
		for (let ms = 0; ms < 40000; ms++) {
			const state = timeline(ms, count);
			assert.ok(state.visible || state.finale);
			assert.ok(state.page >= last);
			last = state.page;
			if (!state.finale) assert.ok(state.shown > 0 && state.shown <= Math.min(3, count - state.page * 3));
		}
	}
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
	assert.equal(live.output.cards.length, 5);
	assert.equal(live.output.cards.some((c) => ["gifts", "followers", "raidsIn"].includes(c.key)), false);
	assert.equal(live.output.cards.some((c) => c.key === "raidsOut"), false);
	for (const file of ["arcade.css", "finale.css"]) assert.equal((await fetch(`${base}/${file}`)).status, 200);
	assert.equal(live.output.settings, undefined);
	const before = live.output.id;
	assert.equal(
		(await (await fetch(`${base}/state?client=test&build=${overlay.build}`, { headers })).json()).output.id,
		before,
	);
	overlay.hide();
	assert.equal(overlay.output, null);
});
