const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { BOTS } = require("../core/model.cjs");
const START = Date.UTC(2026, 10, 29, 12);

// Fixtures never open the real channel profile or a Twitch connection.
function fixture(t) {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-controls-")));
	const store = new Store(root);
	let now = START;
	const engine = new Engine(store, { now: () => now });
	engine.bind({ id: "1", login: "owner" });
	engine.online({ id: "stream1", started: START, title: "Test" });
	const sid = engine.current.sessionId;
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	return { store, engine, sid, now: (v) => now = v };
}

// Populate existing aggregates as if they were collected by the previous version.
function addUser(store, sid, id, login, presence = 0, messages = 1, gifts = 0) {
	store.user({ id, login, name: login }, START);
	for (const [key, n] of Object.entries({ presence, messages, gifts })) store.addCount(sid, id, key, n);
}
// Minimal EventSub payload for the offline collector tests.
function message(id, login = "viewer", text = "космос") {
	return { broadcaster_user_id: "1", chatter_user_id: login, chatter_user_login: login,
		chatter_user_name: login, message_id: id, message: { text } };
}

test("all known bots are excluded from collection even with old saved defaults", (t) => {
	const { store, engine: e } = fixture(t);
	store.saveSettings({ excluded: "nightbot, streamelements, streamlabs, moobot" });
	for (const login of BOTS) assert.equal(e.ingest("channel.chat.message", message(login, login.toUpperCase()), login), false);
	const chatters = BOTS.map((login) => ({ id: login, login }));
	e.presence(chatters, START);
	e.presence(chatters, START + 60000);
	assert.equal(e.report().totals.messages, 0);
	assert.equal(e.report().totals.presence, 0);
	assert.equal(e.report().words.length, 0);
	assert.equal(e.onlineUsers.size, 0);
});
test("custom exclusions accept mentions and case but never guess bot suffixes", (t) => {
	const { store, engine: e } = fixture(t);
	store.saveSettings({ excluded: " @My_Helper; OtherHelper " });
	assert.equal(e.excluded("my_helper"), true);
	assert.equal(e.excluded("OTHERHELPER"), true);
	assert.equal(e.excluded("actual_viewer_bot"), false);
	assert.equal(e.ingest("channel.chat.message", message("human", "actual_viewer_bot"), "human"), true);
});
test("old bot counts disappear from reports without deleting rows or unrelated roles and gifts", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "bot", "fossabot", 900, 500, 5);
	addUser(store, sid, "person", "viewer", 100, 8, 2);
	e.role("bot", "moderator", true);
	const stored = store.db.prepare("SELECT * FROM counts").all();
	for (const query of [{}, { sessionId: sid }, { from: "2026-11-29", to: "2026-11-29" }]) {
		const r = e.report(query);
		assert.equal(r.totals.messages, 8);
		assert.equal(r.totals.presence, 100);
		assert.equal(r.totals.users, 1);
		assert.equal(r.totals.gifts, 7);
		assert.equal(r.gifters.find((u) => u.id === "bot").gifts, 5);
		assert.equal(r.roles[0].user_id, "bot");
	}
	const cards = e.overlayCards({});
	assert.equal(cards.find((c) => c.key === "messages").rows.some((u) => u.name === "fossabot"), false);
	assert.equal(cards.find((c) => c.key === "presence").rows.some((u) => u.name === "fossabot"), false);
	assert.equal(cards.find((c) => c.key === "gifts").rows.some((u) => u.name === "fossabot"), true);
	assert.deepEqual(store.db.prepare("SELECT * FROM counts").all(), stored);
});
test("custom exclusion also filters old counts and removing it restores them", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "helper", 500, 80);
	store.saveSettings({ excluded: "@HELPER" });
	assert.equal(e.report().users.length, 0);
	store.saveSettings({ excluded: "" });
	assert.equal(e.report().users[0].messages, 80);
});
test("ignore-word updates old ratings, future collection and next overlay without deleting terms", (t) => {
	const { store, engine: e, sid } = fixture(t);
	e.ingest("channel.chat.message", message("before", "viewer", "космос космос победа"), "before");
	const before = store.settings();
	assert.equal(e.ignoreWord(" КОСМОС "), true);
	assert.equal(e.ignoreWord("космос"), false);
	assert.deepEqual(e.report({ sessionId: sid }).words.map((w) => w.term), ["победа"]);
	assert.equal(e.overlayCards({}).find((c) => c.key === "words").rows.some((w) => w.name === "космос"), false);
	e.ingest("channel.chat.message", message("after", "viewer", "космос победа"), "after");
	assert.equal(e.report().totals.messages, 2);
	assert.equal(store.db.prepare("SELECT count FROM terms WHERE term='космос'").get().count, 2);
	assert.equal(new Engine(store).report().words.some((w) => w.term === "космос"), false);
	store.saveSettings({ stopwords: before.stopwords });
	assert.equal(e.report().words.find((w) => w.term === "космос").count, 2);
	assert.equal(store.settings().clientId, before.clientId);
});
test("word ignore normalizes yo consistently and never filters emotes with the same label", (t) => {
	const { store, engine: e, sid } = fixture(t);
	e.ingest("channel.chat.message", message("m", "viewer", "ёлочка"), "m");
	store.addTerm(sid, "emote", "twitch:1", "ёлочка");
	e.ignoreWord("ЁЛОЧКА");
	assert.equal(e.report().words.length, 0);
	assert.equal(e.report().emotes.length, 1);
});
test("ignored words are filtered before the top-50 limit", (t) => {
	const { store, engine: e, sid } = fixture(t);
	store.saveSettings({ stopwords: "" });
	const ignored = [];
	for (let i = 0; i < 50; i++) {
		const term = "слово" + String.fromCharCode(0x430 + Math.floor(i / 32), 0x430 + i % 32);
		ignored.push(term.toLocaleLowerCase("ru"));
		store.addTerm(sid, "word", term.toLocaleLowerCase("ru"), term);
		store.addTerm(sid, "word", term.toLocaleLowerCase("ru"), term);
	}
	store.addTerm(sid, "word", "последнее", "последнее");
	store.saveSettings({ stopwords: ignored.join(", ") });
	assert.deepEqual(e.report().words.map((w) => w.term), ["последнее"]);
});
test("invalid words and a full ignore list fail without overwriting settings", (t) => {
	const { store, engine: e } = fixture(t);
	for (const value of [null, {}, "два слова", "<script>", "' OR 1=1", "да", "x".repeat(33)]) assert.throws(() => e.ignoreWord(value));
	store.saveSettings({ stopwords: "a".repeat(12000) });
	const before = store.settings();
	assert.throws(() => e.ignoreWord("космос"), /заполнен/);
	assert.deepEqual(store.settings(), before);
});
test("attendance thresholds use stream time, not viewer rank", (t) => {
	const { store, engine: e, sid } = fixture(t);
	for (const seconds of [0, 299, 300, 599, 600, 1000, 1300]) addUser(store, sid, String(seconds), "u" + seconds, seconds);
	e.offline(START + 1000000);
	const r = e.report({ sessionId: sid });
	assert.equal(r.sessionSeconds, 1000);
	assert.deepEqual([0, 299, 300, 599, 600, 1000, 1300].map((n) => r.users.find((u) => u.id === String(n)).attendance.band), ["low", "low", "medium", "medium", "high", "high", "high"]);
	assert.equal(r.users.find((u) => u.id === "1300").attendance.percent, 100);
});
test("all-time attendance sums every stream with the same thresholds as a selected period", (t) => {
	const { store, engine: e, sid } = fixture(t);
	const seconds = [0, 599, 600, 1199, 1200, 2000, 2600];
	for (const n of seconds) addUser(store, sid, String(n), "u" + n, Math.floor(n / 2));
	addUser(store, sid, "missed", "missed_second_stream", 600);
	e.offline(START + 1000000);
	e.online({ id: "second-day", started: START + 86400000 }, START + 86400000);
	for (const n of seconds) addUser(store, e.current.sessionId, String(n), "u" + n, Math.ceil(n / 2));
	e.offline(START + 86400000 + 1000000);
	for (const query of [{}, { sessionId: "all" }]) {
		const r = e.report(query);
		assert.equal(r.sessionSeconds, null);
		assert.equal(r.periodSeconds, 2000);
		assert.deepEqual(seconds.map((n) => r.users.find((u) => u.id === String(n)).attendance.band),
			["low", "low", "medium", "medium", "high", "high", "high"]);
		assert.equal(r.users.find((u) => u.id === "2600").attendance.percent, 100);
		assert.deepEqual(r.users.find((u) => u.id === "missed").attendance, { percent: 30, band: "medium" });
		assert.deepEqual(r.users, e.report({ from: "2026-11-29", to: "2026-11-30" }).users);
	}
});

test("all-time includes streams with no viewer counts without changing stored aggregates", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "viewer", 600);
	e.offline(START + 1000000);
	e.online({ id: "empty-stream", started: START + 86400000 }, START + 86400000);
	e.offline(START + 86400000 + 1000000);
	const before = store.db.prepare("SELECT * FROM counts").all();
	assert.deepEqual(e.report().users[0].attendance, { percent: 30, band: "medium" });
	assert.deepEqual(store.db.prepare("SELECT * FROM counts").all(), before);
	const reopened = new Store(store.root);
	try {
		assert.deepEqual(new Engine(reopened).report().users[0].attendance, { percent: 30, band: "medium" });
	} finally { reopened.close(); }
});

test("date range attendance sums matching streams including those a viewer missed", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "viewer", 600);
	e.offline(START + 1000000);
	e.online({ id: "second-day", started: START + 86400000 }, START + 86400000);
	const second = e.current.sessionId;
	addUser(store, second, "3", "other", 300);
	e.offline(START + 86400000 + 1000000);
	const r = e.report({ from: "2026-11-29", to: "2026-11-30" });
	assert.equal(r.sessionSeconds, null);
	assert.equal(r.periodSeconds, 2000);
	assert.deepEqual(r.users.find((u) => u.id === "2").attendance, { percent: 30, band: "medium" });
	assert.equal(e.report({ from: "2026-11-29", to: "2026-11-29" }).users[0].attendance.band, "high");
	assert.equal(e.report({ to: "2026-11-29" }).periodSeconds, 1000);
	assert.equal(e.report({ from: "2026-11-30" }).periodSeconds, 1000);
});

test("range attendance excludes gaps and offline counts, and handles an empty period", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "viewer", 600);
	addUser(store, "", "2", "viewer", 99999);
	e.offline(START + 600000);
	e.online({ id: "resumed", started: START + 1200000 }, START + 1200000);
	e.offline(START + 1800000);
	const r = e.report({ from: "2026-11-29" });
	assert.equal(r.periodSeconds, 1200);
	assert.deepEqual(r.users[0].attendance, { percent: 50, band: "medium" });
	const empty = e.report({ from: "2026-12-01" });
	assert.equal(empty.periodSeconds, 0);
	assert.deepEqual(empty.users, []);
	assert.throws(() => e.report({ from: "2026-11-30", to: "2026-11-29" }), /даты/);
});

test("range uses whole selected sessions across midnight and preserves single-session precedence", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "viewer", 600);
	e.offline(START + 14 * 3600000);
	assert.equal(e.report({ from: "2026-11-29", to: "2026-11-29" }).periodSeconds, 14 * 3600);
	assert.equal(e.report({ from: "2026-12-01" }).periodSeconds, 0);
	assert.equal(e.report({ sessionId: sid, from: "2026-12-01" }).periodSeconds, 14 * 3600);
});

test("live range duration stops advancing when the collector disconnects", (t) => {
	const { engine: e, now } = fixture(t);
	now(START + 60000);
	e.online({ id: "stream1", started: START }, START + 60000);
	now(START + 90000);
	assert.equal(e.report({ from: "2026-11-29" }).periodSeconds, 90);
	e.disconnect();
	now(START + 180000);
	assert.equal(e.report({ from: "2026-11-29" }).periodSeconds, 60);
});

test("incoming raid history retains every occurrence and exact timestamp within the selected period", (t) => {
	const { engine: e, sid } = fixture(t);
	const raid = { from_broadcaster_user_id: "9", from_broadcaster_user_login: "raider", from_broadcaster_user_name: "Raider", to_broadcaster_user_id: "1", viewers: 30 };
	e.ingest("channel.raid", raid, "raid-a", START + 15001);
	e.ingest("channel.raid", { ...raid, viewers: 20 }, "raid-b", START + 60599);
	e.ingest("channel.raid", raid, "raid-b", START + 61000);
	e.ingest("channel.raid", { ...raid, from_broadcaster_user_id: "1", to_broadcaster_user_id: "9" }, "out", START + 62000);
	const r = e.report({ sessionId: sid });
	assert.equal(r.raidsIn[0].times, 2);
	assert.equal(r.raidsIn[0].viewers, 50);
	assert.deepEqual(r.raidsInHistory.map((v) => [v.at, v.amount]), [[START + 60599, 20], [START + 15001, 30]]);
	assert.equal(e.report({ from: "2026-12-01" }).raidsInHistory.length, 0);
	assert.equal(e.report({ from: "2026-11-29" }).raidsInHistory.length, 2);
});
test("merged stream duration excludes offline pauses", (t) => {
	const { engine: e, sid } = fixture(t);
	e.offline(START + 600000);
	e.online({ id: "stream2", started: START + 1200000 }, START + 1200000);
	e.offline(START + 1800000);
	assert.equal(e.current, null);
	assert.equal(e.sessions().length, 1);
	assert.equal(e.report({ sessionId: sid }).sessionSeconds, 1200);
	assert.equal(e.report().periodSeconds, 1200);
	assert.equal(e.report({ sessionId: "all" }).periodSeconds, 1200);
});
test("live duration advances only while the engine observes this segment", (t) => {
	const { engine: e, sid, now, store } = fixture(t);
	now(START + 60000);
	e.online({ id: "stream1", started: START }, START + 60000);
	now(START + 90000);
	assert.equal(e.report({ sessionId: sid }).sessionSeconds, 90);
	assert.equal(e.report().periodSeconds, 90);
	e.disconnect();
	now(START + 180000);
	assert.equal(e.report({ sessionId: sid }).sessionSeconds, 60);
	assert.equal(e.report().periodSeconds, 60);
	assert.equal(new Engine(store, { now: () => START + 360000 }).report().periodSeconds, 60);
	assert.equal(new Engine(store, { now: () => START + 360000 }).report({ sessionId: sid }).sessionSeconds, 60);
});
test("zero-length session does not divide by zero or invent a band", (t) => {
	const { store, engine: e, sid } = fixture(t);
	addUser(store, sid, "2", "viewer", 0);
	assert.equal(e.report({ sessionId: sid }).sessionSeconds, 0);
	assert.equal(e.report({ sessionId: sid }).users[0].attendance, null);
	assert.equal(e.report().periodSeconds, 0);
	assert.equal(e.report().users[0].attendance, null);
});
