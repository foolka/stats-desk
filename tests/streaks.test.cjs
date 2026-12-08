const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { Overlay } = require("../core/overlay.cjs");
const { settings } = require("../overlay/streaks.js");
const { captureDeliveries } = require("../core/twitch.cjs");

// Every fixture has its own profile and never authenticates against Twitch.
function setup(t) {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-streak-")));
	const store = new Store(root), engine = new Engine(store);
	engine.bind({ id: "1", login: "owner" });
	const overlay = new Overlay({ store, engine, port: 0 });
	engine.chat = (event) => overlay.command(event);
	t.after(async () => { await overlay.close(); store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	return { store, engine, overlay, root };
}
// Use Twitch's structured notification fields, not the system message text.
function notice(count = 20, uid = "2") {
	return { broadcaster_user_id: "1", chatter_user_id: uid, chatter_user_login: "viewer" + uid, chatter_user_name: "Viewer " + uid, chatter_is_anonymous: false, notice_type: "watch_streak", watch_streak: { streak_count: count } };
}
function chat(text = "!стрики", id = "m1") {
	return { ...notice(), message_id: id, message: { text } };
}
test("streak observation is durable, does not increment messages, and deduplicates deliveries", (t) => {
	const { engine, store } = setup(t);
	assert.equal(engine.ingest("channel.chat.notification", { ...notice(), message_id: "n1" }, "id1", 1000), true);
	assert.equal(engine.ingest("channel.chat.notification", notice(30), "id1", 2000), false);
	assert.equal(engine.ingest("channel.chat.notification", { ...notice(40), message_id: "n1" }, "id2", 3000), false);
	assert.equal(engine.streaks()[0].streak, 20);
	assert.equal(engine.report().totals.messages, 0);
	store.db.exec("PRAGMA wal_checkpoint(FULL)");
	const second = new Store(store.root);
	assert.equal(new Engine(second).streaks()[0].streak, 20);
	second.close();
});
test("new lower streak replaces current, best survives, and old events cannot roll current back", (t) => {
	const { engine } = setup(t);
	engine.ingest("channel.chat.notification", notice(50), "a", 1000);
	engine.ingest("channel.chat.notification", notice(3), "b", 3000);
	engine.ingest("channel.chat.notification", notice(60), "c", 2000);
	assert.deepEqual(engine.streaks().map((u) => [u.streak, u.best, u.observed]), [[3, 60, 3000]]);
});
for (const [name, change] of Object.entries({
	"wrong channel": { broadcaster_user_id: "other" },
	"foreign shared chat": { source_broadcaster_user_id: "other" },
	"anonymous": { chatter_is_anonymous: true },
	"missing user": { chatter_user_id: null },
	"not a milestone": { notice_type: "sub" },
	"chat bot": { chatter_user_login: "nightbot" },
	"string count": { watch_streak: { streak_count: "10" } },
	"negative count": { watch_streak: { streak_count: -1 } },
	"zero count": { watch_streak: { streak_count: 0 } },
	"fractional count": { watch_streak: { streak_count: 1.5 } },
	"huge count": { watch_streak: { streak_count: 1e15 } },
})) test("reject streak: " + name, (t) => {
	const { engine } = setup(t);
	assert.equal(engine.ingest("channel.chat.notification", { ...notice(), ...change }, "id"), false);
	assert.equal(engine.streaks().length, 0);
});
test("plain chat cannot spoof a streak, and collection pause excludes milestones", (t) => {
	const { engine, store } = setup(t);
	engine.ingest("channel.chat.message", chat("смотрит 999 эфиров подряд"), "fake");
	assert.equal(engine.streaks().length, 0);
	store.saveSettings({ collect: false });
	assert.equal(engine.ingest("channel.chat.notification", notice(), "paused"), false);
});
test("top ten orders latest values then login, and exclusions are applied before limit", (t) => {
	const { engine, store, overlay } = setup(t);
	for (let i = 2; i < 17; i++) engine.ingest("channel.chat.notification", notice(i, String(i)), "s" + i);
	store.saveSettings({ excluded: "viewer16,viewer15" });
	overlay.showStreaks();
	assert.equal(overlay.streakOutput.rows.length, 10);
	assert.equal(overlay.streakOutput.rows[0].streak, 14);
	assert.equal(overlay.streakOutput.rows.at(-1).streak, 5);
	engine.ingest("channel.chat.notification", { ...notice(14, "20"), chatter_user_login: "aaa" }, "tie");
	assert.equal(engine.streaks()[0].login, "aaa");
});
test("public command matches exactly, accepts whitespace/CGJ and shares cooldown", (t) => {
	const { overlay, store } = setup(t);
	assert.equal(overlay.command(chat("!СТРИКИ  \u034f"), 100000), true);
	assert.equal(overlay.command(chat(), 105000), false);
	assert.equal(overlay.command(chat(), 135000), false);
	assert.equal(overlay.command(chat("!стрики лишнее"), 170000), false);
	assert.equal(overlay.command(chat("!стри\u034fки"), 170000), false);
	assert.equal(overlay.command(chat("!стрики"), 170000), true);
	store.saveSettings({ streaks: { enabled: false } });
	assert.equal(overlay.command(chat(), 300000), false);
});
test("configured command and zero cooldown work without restarting an active board", (t) => {
	const { overlay, store } = setup(t);
	store.saveSettings({ streaks: { command: "!серии", cooldown: 0, duration: 5 } });
	assert.equal(overlay.command(chat(), 100000), false);
	assert.equal(overlay.command(chat("!серии"), 100000), true);
	assert.equal(overlay.command(chat("!серии"), 104999), false);
	assert.equal(overlay.command(chat("!серии"), 105000), true);
});
test("foreign chat, duplicates and stale queued commands never trigger the overlay", (t) => {
	const { engine, overlay } = setup(t);
	assert.equal(engine.ingest("channel.chat.message", { ...chat("!стрики", "foreign"), source_broadcaster_user_id: "other" }, "foreign"), false);
	assert.equal(overlay.streakOutput, null);
	engine.ingest("channel.chat.message", chat("!стрики", "old"), "old", Date.now() - 25000);
	assert.equal(overlay.streakOutput, null);
	engine.ingest("channel.chat.message", chat(), "live");
	assert.ok(overlay.streakOutput);
	overlay.hideStreaks();
	engine.ingest("channel.chat.message", chat(), "retry");
	assert.equal(overlay.streakOutput, null);
});
test("summary and timed streaks are independent and dim opacity preserves zero", (t) => {
	const { overlay, store } = setup(t);
	store.saveSettings({ dimOpacity: 0 });
	overlay.show({});
	const id = overlay.output.id;
	overlay.showStreaks(1000);
	assert.equal(overlay.output.style.dimOpacity, 0);
	assert.equal(overlay.activeStreaks(31000), null);
	assert.equal(overlay.output.id, id);
	overlay.showStreaks();
	overlay.hide();
	assert.ok(overlay.activeStreaks());
	overlay.hideStreaks();
	assert.equal(overlay.activeStreaks(), null);
});
test("layout and styles clamp safely, retain zero, and preserve unrelated settings", (t) => {
	const s = settings({ x: 9999, y: 9999, width: 1000, fontSize: 40, opacity: 0, border: 0, radius: 0 });
	assert.equal(s.x, 920);
	assert.equal(s.y, 290);
	assert.equal(s.opacity, 0);
	assert.equal(s.border, 0);
	assert.equal(s.radius, 0);
	const { store } = setup(t);
	store.saveSettings({ excluded: "mybot", streaks: { width: 700 } });
	store.saveSettings({ streaks: { color: "#abcdef" } });
	assert.equal(store.settings().streaks.width, 700);
	assert.equal(store.settings().excluded, "mybot");
});
test("adding streak storage preserves a previous schema, counters, identity and WAL", (t) => {
	const { store } = setup(t), identity = store.meta("identity");
	store.db.exec("DROP TABLE streaks");
	store.user({ id: "2", login: "viewer" });
	store.addCount("", "2", "messages", 42);
	const next = new Store(store.root);
	assert.equal(next.meta("identity"), identity);
	assert.equal(new Engine(next).report().totals.messages, 42);
	assert.deepEqual(new Engine(next).streaks(), []);
	next.close();
});

test("streak percentage scale defaults to the old size, persists and keeps scaled bounds inside Full HD", (t) => {
	const { store } = setup(t);
	assert.equal(settings({}).scale, 100);
	store.saveSettings({ streaks: { scale: 50, width: 540, fontSize: 28, x: 1900, y: 1050 } });
	let s = store.settings().streaks;
	assert.equal(s.scale, 50);
	assert.equal(s.width, 540);
	assert.equal(s.fontSize, 28);
	assert.equal(s.x, 1650);
	assert.equal(s.y, 745);
	store.saveSettings({ streaks: { accent: "#abcdef" } });
	assert.equal(store.settings().streaks.scale, 50);
	s = settings({ scale: 200, width: 1000, fontSize: 40, x: 1800, y: 1000 });
	assert.ok(s.x + s.width * s.scale / 100 <= 1920);
	assert.ok(s.y + 790 * s.scale / 100 <= 1080);
	assert.equal(settings({ scale: 0 }).scale, 25);
	assert.equal(settings({ scale: "n/a" }).scale, 100);
});
test("real SDK chat notification subscription passes new Watch Streak payload through pinned adapter", async (t) => {
	const { ApiClient } = await import("@twurple/api");
	const { RefreshingAuthProvider } = await import("@twurple/auth");
	const { EventSubWsListener } = await import("@twurple/eventsub-ws");
	const { engine } = setup(t);
	const listener = new EventSubWsListener({ apiClient: new ApiClient({ authProvider: new RefreshingAuthProvider({ clientId: "offline-test" }) }), logger: { minLevel: "error" } });
	let delivered = 0;
	const sub = listener.onChannelChatNotification("1", "1", () => delivered++);
	t.mock.timers.enable({ apis: ["setTimeout"] });
	captureDeliveries(listener, new Map([[sub, "channel.chat.notification"]]), (type, payload, id) => engine.ingest(type, payload, id));
	listener._handleSingleEventPayload(sub, notice(42), "real-sdk-delivery");
	assert.equal(engine.streaks()[0].streak, 42);
	assert.equal(delivered, 1);
	listener.stop();
});
