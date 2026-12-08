const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { Overlay } = require("../core/overlay.cjs");
const { seedDemo } = require("../core/demo.cjs");
const { timeline } = require("../overlay/timeline.js");

// Use a populated historical channel and an otherwise empty current stream.
function fixture(t) {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-live-summary-")));
	const store = new Store(root), engine = new Engine(store), overlay = new Overlay({ store, engine, port: 0 });
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	seedDemo(engine, true);
	engine.online({ id: "current-test-stream", started: Date.now() - 60000, title: "Текущий тестовый эфир" });
	store.addCount(engine.current.sessionId, "200", "messages", 7);
	return { store, engine, overlay, sessionId: engine.current.sessionId };
}

test("live toggle uses only the observed current session and never accepts all-time filters", (t) => {
	const { engine, overlay, sessionId } = fixture(t);
	assert.ok(engine.report().totals.messages > 7);
	const result = overlay.toggleLiveSummary({ sessionId: "all", from: "2000-01-01" });
	assert.equal(result.visible, true);
	assert.equal(overlay.output.title, "Текущий тестовый эфир");
	assert.deepEqual(overlay.output.cards, engine.overlayCards({ sessionId }));
	assert.equal(overlay.output.cards.find((c) => c.key === "summary").rows[0].value, 7);
	assert.equal(overlay.toggleLiveSummary().visible, false);
	assert.equal(overlay.output, null);
});

test("offline or disconnected collectors never fall back to historical summaries", (t) => {
	const { engine, overlay } = fixture(t);
	engine.disconnect();
	assert.ok(engine.current, "A retained session is not proof of a live stream");
	assert.throws(() => overlay.toggleLiveSummary(), /Текущий эфир не обнаружен/);
	assert.equal(overlay.output, null);
	engine.offline();
	assert.throws(() => overlay.toggleLiveSummary(), /Текущий эфир не обнаружен/);
	assert.equal(overlay.output, null);
});

test("the same toggle can hide a summary or finale even after the stream disconnects", (t) => {
	const { engine, overlay } = fixture(t);
	overlay.toggleLiveSummary();
	engine.disconnect();
	assert.equal(overlay.toggleLiveSummary().visible, false);
	overlay.showFinale();
	assert.equal(overlay.toggleLiveSummary().visible, false);
	overlay.show({ sessionId: "all" });
	assert.equal(overlay.toggleLiveSummary().visible, false);
});

test("subsequent live summaries refresh data without writing settings or interrupting streaks", (t) => {
	const { store, engine, overlay, sessionId } = fixture(t);
	const before = store.settings();
	overlay.showStreaks();
	const streak = overlay.streakOutput;
	overlay.toggleLiveSummary();
	const firstId = overlay.output.id;
	overlay.toggleLiveSummary();
	store.addCount(sessionId, "200", "messages", 4);
	overlay.toggleLiveSummary();
	assert.notEqual(overlay.output.id, firstId);
	assert.equal(overlay.output.cards.find((c) => c.key === "summary").rows[0].value, 11);
	assert.deepEqual(store.settings(), before);
	assert.equal(overlay.streakOutput, streak);
	assert.equal(engine.current.sessionId, sessionId);
});

test("empty optional blocks disappear without changing saved selection or display order", (t) => {
	const { store, engine, sessionId } = fixture(t);
	const order = ["followers", "messages", "raidsIn", "presence", "gifts", "words", "emotes", "summary"];
	store.saveSettings({ blockOrder: order });
	const cards = engine.overlayCards({ sessionId });
	assert.deepEqual(cards.map((c) => c.key), ["messages", "presence", "words", "emotes", "summary"]);
	assert.deepEqual(cards.slice(0, 3).map((c) => c.key), ["messages", "presence", "words"]);
	assert.equal(timeline(6000, cards.length).shown, 3);
	assert.equal(timeline(12050, cards.length).page, 1);
	assert.equal(timeline(21100, cards.length).finale, true);
	assert.deepEqual(store.settings().blockOrder, order);
	assert.ok(store.settings().blocks.includes("gifts"));
	assert.deepEqual(engine.overlayCards({}).map((c) => c.key), order);
});

test("each optional block returns at its configured position as that stream receives data", (t) => {
	const { store, engine, sessionId } = fixture(t);
	store.saveSettings({ blocks: ["followers", "gifts", "raidsIn", "messages"], blockOrder: ["gifts", "followers", "raidsIn", "messages"] });
	store.addCount(sessionId, "200", "gifts", 1);
	assert.deepEqual(engine.overlayCards({ sessionId }).map((c) => c.key), ["gifts", "messages"]);
	engine.ingest("channel.follow", { broadcaster_user_id: "100", user_id: "200", user_login: "neonplayer", user_name: "NeonPlayer", followed_at: new Date().toISOString() }, "new-follow");
	assert.deepEqual(engine.overlayCards({ sessionId }).map((c) => c.key), ["gifts", "followers", "messages"]);
	engine.ingest("channel.raid", { to_broadcaster_user_id: "100", from_broadcaster_user_id: "200", from_broadcaster_user_login: "neonplayer", from_broadcaster_user_name: "NeonPlayer", viewers: 15 }, "new-raid");
	assert.deepEqual(engine.overlayCards({ sessionId }).map((c) => c.key), ["gifts", "followers", "raidsIn", "messages"]);
	assert.equal(engine.overlayCards({ sessionId }).find((c) => c.key === "raidsIn").rows[0].value, "1 рейд.");
});

test("selecting only empty optional blocks reports a clear error instead of starting an empty show", (t) => {
	const { store, overlay } = fixture(t);
	store.saveSettings({ blocks: ["gifts", "followers", "raidsIn"] });
	assert.throws(() => overlay.toggleLiveSummary(), /Нет блоков для показа/);
	assert.equal(overlay.view().visible, false);
});
