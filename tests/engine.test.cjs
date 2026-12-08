const { test } = require("node:test"),
	assert = require("node:assert/strict"),
	fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path");
const { Store } = require("../core/store.cjs"),
	{ Engine, tokens } = require("../core/engine.cjs"),
	{ settings } = require("../core/model.cjs");
function setup(t) {
	const root = fs.realpathSync.native(
			fs.mkdtempSync(path.join(os.tmpdir(), "stats-test-")),
		),
		store = new Store(root);
	let now = 100000000;
	const engine = new Engine(store, { now: () => now });
	engine.bind({ id: "1", login: "owner" });
	t.after(() => {
		store.close();
		fs.rmSync(root, { recursive: true, force: true });
	});
	return { root, store, engine, setNow: (n) => (now = n) };
}
function chat(id = "m1", text = "Привет космос космос!", uid = "2") {
	return {
		broadcaster_user_id: "1",
		chatter_user_id: uid,
		chatter_user_login: "viewer" + uid,
		chatter_user_name: "Viewer " + uid,
		message_id: id,
		message: { text, fragments: [{ type: "text", text }] },
	};
}
function online(e, id = "s1", at = 100000000) {
	e.online({ id, started: at, title: "Эфир" }, at);
}
test("message delivery IDs prevent duplicate counters and word counts", (t) => {
	const { engine: e } = setup(t);
	online(e);
	e.ingest("channel.chat.message", chat(), "delivery");
	e.ingest("channel.chat.message", chat(), "retry");
	assert.equal(e.report().totals.messages, 1);
	assert.equal(e.report().words[0].label, "космос");
	assert.equal(e.report().words[0].count, 2);
});
test("persistent duplicate guard survives reopening engine", (t) => {
	const { store, engine: e } = setup(t);
	e.ingest("channel.chat.message", chat(), "d");
	const next = new Engine(store);
	next.ingest("channel.chat.message", chat(), "new");
	assert.equal(next.report().totals.messages, 1);
});
test("foreign shared chat messages excluded", (t) => {
	const { engine: e } = setup(t);
	e.ingest(
		"channel.chat.message",
		{ ...chat(), source_broadcaster_user_id: "99" },
		"d",
	);
	assert.equal(e.report().totals.messages, 0);
});
test("wrong channel ignored", (t) => {
	const { engine: e } = setup(t);
	e.ingest(
		"channel.chat.message",
		{ ...chat(), broadcaster_user_id: "99" },
		"d",
	);
	assert.equal(e.report().totals.messages, 0);
});
test("excluded bots do not add statistics", (t) => {
	const { engine: e } = setup(t);
	e.ingest(
		"channel.chat.message",
		{ ...chat(), chatter_user_login: "Nightbot" },
		"d",
	);
	assert.equal(e.report().totals.messages, 0);
});
test("commands count as messages but not as popular words", (t) => {
	const { engine: e } = setup(t);
	e.ingest("channel.chat.message", chat("m", "!обнять @someone"), "d");
	assert.equal(e.report().totals.messages, 1);
	assert.equal(e.report().words.length, 0);
});
test("offline messages belong only to all-time", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	e.offline();
	e.ingest("channel.chat.message", chat(), "d");
	assert.equal(e.report().totals.messages, 1);
	assert.equal(e.report({ sessionId: sid }).totals.messages, 0);
});
test("collect pause excludes new messages", (t) => {
	const { engine: e, store } = setup(t);
	store.saveSettings({ collect: false });
	assert.equal(e.ingest("channel.chat.message", chat(), "d"), false);
	assert.equal(e.report().totals.messages, 0);
});
test("confirmed interruption shorter than 30 minutes merges", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	e.offline(100060000);
	online(e, "s2", 100060000 + 29 * 60000);
	assert.equal(e.current.sessionId, sid);
	assert.equal(e.sessions().length, 1);
});
test("exactly 30 minutes creates a new stream session", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	e.offline(100060000);
	online(e, "s2", 100060000 + 30 * 60000);
	assert.notEqual(e.current.sessionId, sid);
});
test("same Twitch stream resumes its existing session", (t) => {
	const { engine: e, store } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	const next = new Engine(store);
	online(next, "s1", 100000000);
	assert.equal(next.current.sessionId, sid);
});
test("unknown offline gap never fabricates a merge", (t) => {
	const { engine: e, store } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	const next = new Engine(store);
	next.offline(100060000);
	online(next, "s2", 100120000);
	assert.notEqual(next.current.sessionId, sid);
});
test("only intersections of complete fresh chatter snapshots accrue time", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const a = { id: "2", login: "two" },
		b = { id: "3", login: "three" };
	e.presence([a, b], 100000000);
	e.presence([a], 100060000);
	const users = e.report().users;
	assert.equal(users.find((u) => u.id === "2").presence, 60);
	assert.equal(users.find((u) => u.id === "3").presence, 0);
});
test("no time accrued across a missing or stale poll", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const a = { id: "2", login: "two" };
	e.presence([a], 100000000);
	e.presence([a], 100180000);
	assert.equal(e.report().totals.presence, 0);
	e.resetPresence();
	e.presence([a], 100240000);
	assert.equal(e.report().totals.presence, 0);
});
test("disconnect, offline and restart clear presence evidence", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const a = { id: "2", login: "two" };
	e.presence([a], 100000000);
	e.disconnect();
	e.presence([a], 100060000);
	assert.equal(e.report().totals.presence, 0);
	assert.equal(e.onlineUsers.size, 0);
});
test("gifts count bundle total once, not subscriber notifications", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const v = {
		broadcaster_user_id: "1",
		user_id: "2",
		user_login: "viewer",
		total: 5,
		is_anonymous: false,
		tier: "1000",
	};
	e.ingest("channel.subscription.gift", v, "gift");
	e.ingest("channel.subscription.gift", v, "gift");
	e.ingest("channel.subscribe", v, "sub");
	assert.equal(e.report().totals.gifts, 5);
});
test("anonymous donor identity is never exposed", (t) => {
	const { engine: e } = setup(t);
	e.ingest(
		"channel.subscription.gift",
		{
			broadcaster_user_id: "1",
			user_id: "secret",
			user_login: "secret",
			total: 3,
			is_anonymous: true,
		},
		"gift",
	);
	assert.equal(e.report().users[0].id, "anonymous");
	assert.equal(e.report().gifts[0].name, "Анонимно");
});
test("failed transaction rolls back the dedup claim", (t) => {
	const { engine: e, store } = setup(t);
	const bad = { broadcaster_user_id: "1", user_id: "2", total: -2 };
	assert.throws(() => e.ingest("channel.subscription.gift", bad, "gift"));
	assert.equal(
		store.db.prepare("SELECT * FROM seen WHERE id=?").get("gift"),
		undefined,
	);
});
test("incoming and outgoing raids identify the opposite channel", (t) => {
	const { engine: e } = setup(t);
	const raid = {
		from_broadcaster_user_id: "2",
		from_broadcaster_user_login: "friend",
		to_broadcaster_user_id: "1",
		to_broadcaster_user_login: "owner",
		viewers: 40,
	};
	e.ingest("channel.raid", raid, "r1");
	e.ingest("channel.raid", raid, "r2");
	e.ingest(
		"channel.raid",
		{
			...raid,
			from_broadcaster_user_id: "1",
			to_broadcaster_user_id: "3",
			to_broadcaster_user_login: "other",
		},
		"r3",
	);
	assert.equal(e.report().raidsIn[0].times, 2);
	assert.equal(e.report().raidsIn[0].viewers, 80);
	assert.equal(e.report().raidsOut[0].id, "3");
	const cards = e.overlayCards({});
	assert.equal(cards.find((c) => c.key === "raidsIn").rows[0].value, "2 рейд.");
	assert.equal(cards.some((c) => c.key === "raidsOut"), false);
});
test("follow timestamps deduplicate across deliveries", (t) => {
	const { engine: e } = setup(t);
	const follow = {
		broadcaster_user_id: "1",
		user_id: "2",
		user_login: "friend",
		followed_at: new Date(100000000).toISOString(),
	};
	e.ingest("channel.follow", follow, "f1");
	e.ingest("channel.follow", follow, "f2");
	assert.equal(e.report().totals.followers, 1);
});
test("existing role has unknown date until manually specified", (t) => {
	const { engine: e } = setup(t);
	e.syncRoles("vip", [{ id: "2", login: "friend" }]);
	assert.equal(e.report().roles[0].granted, null);
	e.manualRoleDate({ userId: "2", role: "vip", days: 14 });
	assert.equal(e.report().roles[0].source, "manual");
	e.syncRoles("vip", [{ id: "2", login: "friend" }]);
	assert.equal(e.report().roles[0].granted, 100000000 - 14 * 86400000);
});
test("role event is recorded and removal invalidates its old date", (t) => {
	const { engine: e } = setup(t);
	const v = { broadcaster_user_id: "1", user_id: "2", user_login: "friend" };
	e.ingest("channel.vip.add", v, "v1", 100000000);
	assert.equal(e.report().roles[0].granted, 100000000);
	e.ingest("channel.vip.remove", v, "v2", 100060000);
	assert.equal(e.report().roles.length, 0);
	e.syncRoles("vip", [{ id: "2", login: "friend" }], 100120000);
	assert.equal(e.report().roles[0].granted, null);
});
test("stale role snapshots do not overwrite newer live changes", (t) => {
	const { engine: e, store } = setup(t);
	store.user({ id: "2", login: "friend" });
	e.role("2", "vip", true, 200, "event");
	e.syncRoles("vip", [], 100);
	assert.equal(e.report().roles.length, 1);
	e.role("2", "vip", false, 300, "event");
	e.syncRoles("vip", [{ id: "2", login: "friend" }], 250);
	assert.equal(e.report().roles.length, 0);
});
test("manual role age rejects negative and fractional values", (t) => {
	const { engine: e } = setup(t);
	for (const days of [-1, 0.5, NaN, 50000])
		assert.throws(() => e.manualRoleDate({ userId: "2", role: "vip", days }));
});
test("database cannot silently switch channel identities", (t) => {
	const { engine: e } = setup(t);
	assert.throws(() => e.bind({ id: "other", login: "other" }), /другому/);
});
test("native emotes and unicode emoji are counted separately from words", () => {
	const parsed = tokens(
		{
			fragments: [
				{
					type: "text",
					text: "Привет https://test.com/secret @Viewer космос 😍😍",
				},
				{ type: "emote", text: "Kappa", emote: { id: "25" } },
				{ type: "mention", text: "someone" },
			],
		},
		settings(),
	);
	assert.deepEqual(parsed.words, ["космос"]);
	assert.equal(parsed.emotes.length, 3);
	assert.equal(parsed.emotes[2].id, "twitch:25");
});
test("only chosen blocks reach OBS snapshots", (t) => {
	const { engine: e, store } = setup(t);
	store.saveSettings({ blocks: ["words"] });
	assert.deepEqual(
		e.overlayCards({}).map((c) => c.key),
		["words"],
	);
	assert.equal(
		JSON.stringify(e.overlayCards({})).includes("overlayKey"),
		false,
	);
});
test("empty block selection remains empty and opacity zero is preserved", () => {
	const s = settings({ blocks: [], opacity: 0 });
	assert.equal(s.opacity, 0);
	assert.deepEqual(s.blocks, []);
});
test("invalid period and session filters fail clearly", (t) => {
	const { engine: e } = setup(t);
	assert.throws(() => e.report({ from: "bad" }));
	assert.throws(() => e.report({ sessionId: "missing" }));
});
test("all-time totals include multiple independent stream sessions", (t) => {
	const { engine: e } = setup(t);
	online(e);
	const sid = e.current.sessionId;
	e.ingest("channel.chat.message", chat("first"), "d1");
	e.offline(100060000);
	online(e, "second", 200000000);
	e.ingest("channel.chat.message", chat("second"), "d2");
	assert.equal(e.report().totals.messages, 2);
	assert.equal(e.report({ sessionId: sid }).totals.messages, 1);
});
test("a previously seen old stream cannot replace the current stream", (t) => {
	const { engine: e } = setup(t);
	online(e);
	e.offline(100060000);
	online(e, "s2", 102000000);
	const current = e.current;
	e.online({ id: "s1", started: 100000000 }, 102100000);
	assert.deepEqual(e.current, current);
});
test("duplicate offline delivery cannot close a later stream", (t) => {
	const { engine: e } = setup(t);
	online(e);
	e.ingest(
		"stream.offline",
		{ broadcaster_user_id: "1" },
		"offline-1",
		100060000,
	);
	online(e, "s2", 100120000);
	assert.equal(
		e.ingest(
			"stream.offline",
			{ broadcaster_user_id: "1" },
			"offline-1",
			100180000,
		),
		false,
	);
	assert.equal(e.current.id, "s2");
});
test("queued offline event older than the current stream cannot close it", (t) => {
	const { engine: e } = setup(t);
	online(e, "s2", 100120000);
	e.ingest(
		"stream.offline",
		{ broadcaster_user_id: "1" },
		"old-offline",
		100060000,
	);
	assert.equal(e.current.id, "s2");
});
