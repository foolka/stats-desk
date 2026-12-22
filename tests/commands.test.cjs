const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Store } = require("../core/store.cjs");
const { Engine } = require("../core/engine.cjs");
const { Overlay } = require("../core/overlay.cjs");

const percent = { trigger: "!хорни", metric: "percent", bots: "@StreamElements, @mybot", board: { command: "!топ", title: "Результаты", duration: 5, cooldown: 30 } };
const count = { trigger: "!кусь", metric: "count", board: { command: "!укусы", cooldown: 0, duration: 5 } };
const block = (trigger, limit = 5) => ({ trigger, title: "Рейтинг " + trigger, limit });

// Real delivery, transaction, persistence and ranking code with a controllable clock.
function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "stats-commands-"));
	let at = 1700000000000, index = 0;
	const store = new Store(root), engine = new Engine(store, { now: () => at });
	engine.bind({ id: "owner", login: "owner" });
	const overlay = new Overlay({ store, engine, port: 0 });
	engine.chat = (event, time) => overlay.command(event, time);
	store.saveSettings({ commands: [percent, count] });
	engine.online({ id: "stream", started: at });
	const session = engine.current.sessionId;
	const send = (login, text, extra = {}) => {
		const id = String(++index);
		engine.ingest("channel.chat.message", {
			broadcaster_user_id: "owner", chatter_user_id: login, chatter_user_login: login,
			chatter_user_name: login, message: { text }, message_id: id, ...extra,
		}, id, ++at);
		return id;
	};
	const advance = ms => at += ms;
	t.after(() => { if (store.db.isOpen) store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	return { engine, store, root, overlay, send, advance, session };
}
test("only viewer words reach session, all-time and OBS rankings without losing chat replies", t => {
	const { engine, send, session, store } = fixture(t);
	send("petya", "!хорни");
	send("owner", "@petya, результат 74%", { chatter_user_login: "renamed_owner" });
	send("guest", "!хорни");
	send("MyBot", "@guest, результат 38%");
	send("streamelements", "результат результат");
	send("owner", "космос космос", {
		message: { text: "космос космос Kappa", fragments: [
			{ type: "text", text: "космос космос " },
			{ type: "emote", text: "Kappa", emote: { id: "25" } },
		] },
	});
	assert.deepEqual(engine.commandRows(percent).map(row => row.result), [74, 38]);
	assert.equal(engine.report().users.find(user => user.id === "owner").messages, 2);
	assert.equal(engine.report().emotes[0].label, "Kappa");
	assert.deepEqual(engine.report().words, []);
	send("guest", "космос");
	for (const query of [{ sessionId: session }, {}]) {
		assert.deepEqual(engine.report(query).words.map(w => [w.term, w.count]), [["космос", 1]]);
		assert.deepEqual(engine.overlayCards(query).find(c => c.key === "words").rows, [{ name: "космос", value: 1 }]);
	}
	assert.deepEqual(new Engine(store).report().words.map(w => w.term), ["космос"]);
});
test("bot badges exclude only the marked messages, not moderators or similar names", t => {
	const { engine, send } = fixture(t);
	const mod = { set_id: "moderator", id: "1" };
	send("helper", "рассылка", { badges: [mod, { set_id: "bot-badge", id: "1" }] });
	send("helper", "звездопад", { badges: [mod] });
	send("mybot_fan", "звездопад");
	assert.deepEqual(engine.report().words.map(w => [w.term, w.count]), [["звездопад", 2]]);
});
test("match by viewer rather than arrival order, ignore duplicates and untrusted senders", t => {
	const { send, engine } = fixture(t);
	send("petya2", "!ХОРНИ  \u034f");
	send("petya", "!хорни");
	send("fake", "@petya2, 100%");
	send("owner", "@petya2, 99%", { source_broadcaster_user_id: "foreign" });
	send("streamelements", "@PETYA, итог 53,5 % и 3 места");
	send("owner", "petya2, твой результат 0%!");
	send("petya2", "!хорни");
	send("owner", "petya2, теперь 92%");
	assert.deepEqual(engine.commandRows(percent).map(u => [u.login, u.value]), [["petya", "53,5%"], ["petya2", "0%"]]);
	assert.equal(engine.commandRows({ ...percent, ascending: true })[0].login, "petya2");
	assert.ok(!engine.report().users.some(u => u.login === "streamelements"));
});
test("first numeric result survives reconnect, restart, merged stream and new session", t => {
	const { send, store, engine, advance, root, session } = fixture(t);
	send("petya", "!хорни");
	send("mybot", "petya, 12%");
	engine.offline();
	engine.online({ id: "resume", started: advance(60000) });
	assert.equal(engine.current.sessionId, session);
	send("petya", "!хорни");
	send("owner", "petya, 42%");
	assert.equal(engine.commandRows(percent)[0].result, 12);
	engine.offline();
	store.close();
	const reopened = new Store(root);
	try {
		const second = new Engine(reopened);
		second.online({ id: "resume", started: advance(1) }, advance(1));
		assert.equal(second.commandRows(percent)[0].result, 12);
		second.offline(advance(2000));
		second.online({ id: "another", started: advance(1800000) }, advance(1));
		assert.notEqual(second.current.sessionId, session);
		assert.deepEqual(second.commandRows(percent), []);
	} finally { reopened.close(); }
});
test("a repeat before a result requires an explicit Twitch reply to the first message", t => {
	const { send, engine } = fixture(t);
	const first = send("petya", "!хорни");
	const second = send("petya", "!хорни");
	send("owner", "@petya: 99%");
	send("owner", "88%", { reply: { parent_message_id: second } });
	assert.deepEqual(engine.commandRows(percent), []);
	send("owner", "13%", { reply: { parent_message_id: first } });
	assert.equal(engine.commandRows(percent)[0].value, "13%");
});
test("a direct reply can contain a signed decimal without the name; wrong parent ignored", t => {
	const { send, engine, store } = fixture(t);
	const rule = { ...percent, metric: "number" };
	store.saveSettings({ commands: [rule] });
	const id = send("user77", "!хорни");
	send("owner", "@user77 99", { reply: { parent_message_id: "different" } });
	send("owner", "Результат: -12.75!", { reply: { parent_message_id: id } });
	assert.equal(engine.commandRows(rule)[0].result, -12.75);
});
test("plain scores are numeric, not bounded like a die or a percent, in both leaderboards", t => {
	const { send, engine, store, session } = fixture(t);
	const dice = { ...percent, trigger: "!кубики", metric: "number" };
	store.saveSettings({ commands: [dice], commandBlocks: [block(dice.trigger, 10)], blocks: ["command:!кубики"] });
	const examples = [
		["user1", "−350", -350], ["user2", "0", 0], ["user3", "17", 17],
		["user4", "+267, шанс 5%", 267], ["user5", "1 250,75", 1250.75],
		["user6", "1\u00a0234\u202f567", 1234567], ["user7", "1234567890", 1234567890],
	];
	for (const [login, text] of examples) {
		send(login, "!кубики");
		send("streamelements", "@" + login + ", выпало " + text + "!");
	}
	send("user3", "!кубики");
	send("owner", "user3: 9999");
	const scores = examples.map(([, , score]) => score);
	assert.deepEqual(engine.commandRows({ ...dice, ascending: true }).map(row => row.result), scores);
	assert.deepEqual(engine.commandRows(dice).map(row => row.result), [...scores].reverse());
	const rows = engine.overlayCards({ sessionId: session })[0].rows;
	assert.deepEqual(rows.map(row => row.value.replace(/\s/g, "")), ["1234567890", "1234567", "1250,75", "267", "17", "0", "-350"]);
});
test("numbers and percentages stay separate, including ambiguous scores and precision limits", t => {
	const { send, store, engine, advance } = fixture(t);
	const luck = { ...percent, metric: "number", trigger: "!удача", board: { command: "!топудача" } };
	store.saveSettings({ commands: [luck, percent] });
	send("tester", "!хорни");
	send("owner", "@tester: 150% из 200");
	assert.equal(engine.commandRows(percent)[0].value, "150%");
	for (const [login, text] of [["alice", "90%"], ["bob", "10 и 20, шанс 4%"], ["chris", "9007199254740993"]]) {
		send(login, "!удача");
		send("owner", "@" + login + ", " + text);
	}
	advance(21000);
	assert.deepEqual(engine.commandRows(luck), []);
	const issues = engine.commandIssues({}).join(" ");
	assert.match(issues, /нет числа без %/);
	assert.match(issues, /несколько чисел/);
	assert.match(issues, /без потери точности/);
});
test("missing and ambiguous answers reported privately; late and duplicate calls do not repair a lost first attempt", t => {
	const { send, engine, advance, store, overlay } = fixture(t);
	for (const user of ["a", "b", "c"]) send(user, "!хорни");
	send("owner", "a: 20% или 70%?");
	send("owner", "@b: нет цифры");
	advance(21000);
	send("c", "!хорни");
	send("owner", "c: 44%");
	assert.deepEqual(engine.commandRows(percent), []);
	const issues = engine.commandIssues({}).join("; ");
	assert.match(issues, /несколько чисел/);
	assert.match(issues, /нет процента/);
	assert.match(issues, /Нет ответа/);
	assert.equal(overlay.showCommand(percent.trigger), false);
	store.saveSettings({ commandBlocks: [block("!хорни")], blocks: ["summary", "command:!хорни"] });
	overlay.show({});
	assert.deepEqual(overlay.output.cards.map(c => c.key), ["summary"]);
	assert.ok(!JSON.stringify(overlay.output).includes("mybot"));
});
test("no guessing with simultaneous commands; optional phrase and exact parent disambiguate", t => {
	const { send, engine, store, advance } = fixture(t);
	const other = { ...percent, trigger: "!б", board: { command: "!топб" } };
	store.saveSettings({ commands: [percent, other] });
	send("viewer", "!хорни");
	const id = send("viewer", "!б");
	send("owner", "@viewer: 7%");
	assert.equal(engine.commandRows(other).length, 0);
	send("owner", "40%", { reply: { parent_message_id: id } });
	assert.equal(engine.commandRows(other)[0].result, 40);
	advance(21000);
	assert.match(engine.commandIssues({})[0], /нескольким/);
	store.saveSettings({ commands: [{ ...percent, hint: "Хорни" }, other] });
	send("two", "!хорни");
	send("two", "!б");
	send("owner", "two: 45%");
	assert.equal(engine.commandRows(other).length, 2);
});
test("usage counts, final custom command, sorting, limits, filters and exclusion", t => {
	const { engine, store, send, session, advance } = fixture(t);
	const id = send("anna", "!КУСЬ @another");
	send("anna", "!кусь", { message_id: id });
	send("anna", "!кусьдруга");
	send("anna", "привет !кусь");
	send("anna", "!ку\u034fсь");
	send("streamelements", "!кусь");
	send("anna", "!кусь", { source_broadcaster_user_id: "other" });
	send("anna", "!Обнять @test");
	for (let i = 1; i < 14; i++) send("viewer" + i, "!кусь");
	send("viewer5", "!кусь @target");
	assert.equal(engine.commandRows(count).length, 10);
	assert.equal(engine.commandRows(count)[0].result, 2);
	store.saveSettings({ commandBlocks: [block("!обнять", 1), block("!кусь", 10)], excluded: "viewer5",
		blocks: ["command:!кусь", "command:!обнять"], blockOrder: ["command:!обнять"] });
	const cards = engine.overlayCards({ sessionId: session });
	assert.deepEqual(cards.map(c => c.rows.length), [1, 10]);
	assert.equal(cards[1].rows[0].name, "anna");
	assert.equal(cards[1].rows[0].value, "1");
	assert.deepEqual(engine.overlayCards({ from: "2033-01-01" }), []);
	engine.offline();
	send("anna", "!кусь");
	assert.equal(engine.commandRows(count).length, 0);
	engine.online({ id: "other", started: advance(1900000) });
	send("anna", "!кусь");
	assert.equal(engine.overlayCards({})[1].rows[0].value, "2");
	assert.equal(engine.overlayCards({ sessionId: session })[1].rows[0].value, "1");
});
test("public triggers share a board, not a cooldown; disabled, paused and stale messages", t => {
	const { send, overlay, store, advance } = fixture(t);
	send("anna", "!кусь");
	send("anna", "!хорни");
	send("owner", "anna 10%");
	send("bob", "!топ extra");
	assert.equal(overlay.streakOutput, null);
	send("bob", "!ТОП \u034f");
	assert.equal(overlay.streakOutput.rows[0].value, "10%");
	send("bob", "!укусы");
	assert.equal(overlay.streakOutput.trigger, "!хорни");
	advance(5100);
	send("bob", "!топ");
	assert.equal(overlay.activeStreaks(advance(1)), null);
	send("bob", "!укусы");
	assert.equal(overlay.streakOutput.trigger, "!кусь");
	advance(5100);
	send("bob", "!укусы");
	assert.equal(overlay.streakOutput.trigger, "!кусь");
	store.saveSettings({ collect: false });
	overlay.hideCommand();
	send("bob", "!топ");
	assert.equal(overlay.streakOutput, null);
});
test("adding and editing a summary block never enables previously unchecked statistics", t => {
	const { store } = fixture(t);
	store.saveSettings({ blocks: [] });
	store.saveSettings({ commandBlocks: [block("!кусь")] });
	assert.deepEqual(store.settings().blocks, ["command:!кусь"]);
	store.saveSettings({ blocks: [] });
	store.saveSettings({ commandBlocks: [block("!кусь", 7), block("!хорни")] });
	assert.deepEqual(store.settings().blocks, ["command:!хорни"]);
});
test("collisions and invalid limits do not overwrite settings", t => {
	const { store } = fixture(t);
	const before = store.settings();
	for (const command of ["!СТРИКИ", "!кусь", "!топ", "bad text"]) {
		assert.throws(() => store.saveSettings({ commands: [percent, { ...count, board: { command } }] }));
	}
	assert.throws(() => store.saveSettings({ streaks: { command: "!укусы" } }));
	for (const n of [0, 11, 1.2]) assert.throws(() => store.saveSettings({ commandBlocks: [block("!тест", n)] }));
	assert.deepEqual(store.settings(), before);
});
