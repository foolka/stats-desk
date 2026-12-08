const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { Overlay } = require("../core/overlay.cjs");

// Populate a real isolated database with an owner ahead of six ordinary viewers.
function fixture(t, ownerId = "73001") {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-overlay-owner-")));
	const now = Date.parse("2026-12-01T12:00:00Z");
	const store = new Store(root), engine = new Engine(store, { now: () => now });
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	engine.bind({ id: ownerId, login: "channel_owner" });
	engine.online({ id: "owner-test-stream", started: now - 3600000, title: "Test stream" });
	const sessionId = engine.current.sessionId;
	store.user({ id: ownerId, login: "channel_owner", name: "ChannelOwner" });
	for (const key of ["presence", "messages", "gifts"]) store.addCount(sessionId, ownerId, key, 3600);
	for (let i = 1; i <= 6; i++) {
		const id = "8000" + i;
		store.user({ id, login: "viewer" + i, name: "Viewer" + i });
		store.addCount(sessionId, id, "presence", 3600 - i * 60);
	}
	return { store, engine, sessionId, ownerId };
}

test("presence summaries omit any channel owner before taking the top five, for all supported periods", t => {
	for (const ownerId of ["73001", "93002"]) {
		const { engine, sessionId } = fixture(t, ownerId);
		for (const query of [{ sessionId }, { sessionId: "all" }, {}, { from: "2026-12-01", to: "2026-12-01" }]) {
			const rows = engine.overlayCards(query).find(c => c.key === "presence").rows;
			assert.deepEqual(rows.map(r => r.name), ["Viewer1", "Viewer2", "Viewer3", "Viewer4", "Viewer5"]);
			assert.deepEqual(rows.map(r => r.value), ["59 мин", "58 мин", "57 мин", "56 мин", "55 мин"]);
		}
	}
});

test("owner identity uses the stable Twitch ID, not a saved login or display name", t => {
	const { store, engine, ownerId } = fixture(t);
	store.user({ id: ownerId, login: "a_new_login", name: "RenamedOwner" });
	store.user({ id: "80001", login: "channel_owner", name: "ChannelOwner" });
	const names = engine.overlayCards({}).find(c => c.key === "presence").rows.map(r => r.name);
	assert.equal(names.includes("RenamedOwner"), false);
	assert.equal(names[0], "ChannelOwner", "A different account with the old name remains eligible");
});

test("overlay filtering never changes reports, stored counts, settings or other leaderboards", t => {
	const { store, engine } = fixture(t), before = engine.report(), settings = store.settings();
	const counts = store.db.prepare("SELECT * FROM counts ORDER BY user_id").all();
	const cards = engine.overlayCards({});
	for (const key of ["messages", "gifts"]) assert.equal(cards.find(c => c.key === key).rows[0].name, "ChannelOwner");
	assert.deepEqual(engine.report(), before);
	assert.deepEqual(store.settings(), settings);
	assert.deepEqual(store.db.prepare("SELECT * FROM counts ORDER BY user_id").all(), counts);
	assert.ok(before.users.some(u => u.name === "ChannelOwner"));
});

test("live OBS summary excludes the owner without requiring an active authorization connection", t => {
	const { store, engine } = fixture(t), overlay = new Overlay({ store, engine, port: 0 });
	overlay.toggleLiveSummary();
	assert.equal(overlay.output.cards.find(c => c.key === "presence").rows.some(r => r.name === "ChannelOwner"), false);
	engine.disconnect();
	overlay.show({ sessionId: "all" });
	assert.equal(overlay.output.cards.find(c => c.key === "presence").rows.some(r => r.name === "ChannelOwner"), false);
});

test("owner-only, missing-owner and unbound profiles produce valid presence lists", t => {
	const { store, engine, ownerId } = fixture(t);
	store.db.prepare("DELETE FROM counts WHERE user_id != ?").run(ownerId);
	assert.deepEqual(engine.overlayCards({}).find(c => c.key === "presence").rows, []);
	store.setMeta("channel", { id: "11111", login: "other_owner" });
	assert.equal(engine.overlayCards({}).find(c => c.key === "presence").rows[0].name, "ChannelOwner");
	store.setMeta("channel", null);
	assert.equal(engine.overlayCards({}).find(c => c.key === "presence").rows[0].name, "ChannelOwner");
});
