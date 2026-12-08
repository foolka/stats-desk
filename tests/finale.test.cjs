const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const finale = require("../overlay/finale.js"), model = require("../core/model.cjs");
const { Store } = require("../core/store.cjs"), { Engine } = require("../core/engine.cjs"), { Overlay } = require("../core/overlay.cjs");

test("existing profiles get a narrower board and the original ending without a database rewrite", () => {
	const old = { blocks: ["messages"], accent: "#112233", streaks: { scale: 125 } }, saved = JSON.stringify(old);
	const s = model.settings(old);
	assert.equal(s.summaryWidth, 82);
	assert.equal(s.finale.blocks.title.text, "СПАСИБО\nЗА СТРИМ!");
	assert.equal(s.finale.enabled, true);
	assert.equal(s.streaks.scale, 125);
	assert.equal(JSON.stringify(old), saved);
});
test("summary width stays bounded and preserves an explicit custom width", () => {
	assert.equal(model.settings({ summaryWidth: 77 }).summaryWidth, 77);
	assert.equal(model.settings({ summaryWidth: -9 }).summaryWidth, 55);
	assert.equal(model.settings({ summaryWidth: 999 }).summaryWidth, 94);
	assert.equal(model.settings({ summaryWidth: "invalid" }).summaryWidth, 82);
});
test("ending keeps hidden text, blank labels, mode choices and false toggles", () => {
	const s = finale.settings({ enabled: false, decoration: false, mode: "custom", html: "<div>Спасибо</div>", css: ".title {color:red}", blocks: { title: { enabled: false, text: "" } } });
	assert.equal(s.enabled, false); assert.equal(s.decoration, false);
	assert.equal(s.blocks.title.text, ""); assert.equal(s.blocks.title.enabled, false);
	assert.equal(s.html, "<div>Спасибо</div>");
	const changed = finale.merge(s, { mode: "template", blocks: { title: { text: "Новый заголовок" } } });
	assert.equal(changed.blocks.title.enabled, false);
	assert.equal(changed.html, s.html); assert.equal(changed.css, s.css);
	assert.equal(finale.settings({ mode: "unknown" }).mode, "template");
	assert.deepEqual(finale.settings(null), finale.settings());
});
test("oversized custom code is rejected instead of replacing a saved template", () => {
	assert.throws(() => finale.merge({}, { html: "a".repeat(finale.LIMIT + 1) }), /200 000/);
	assert.throws(() => finale.merge({}, { css: {} }), /200 000/);
	assert.equal(finale.settings({ blocks: { title: { text: "a".repeat(300) } } }).blocks.title.text.length, 100);
});
test("custom document fixes its security policy before user code and escapes CSS end tags", () => {
	const doc = finale.documentHtml("<div>safe</div>", "</style><script>parent.pwned=1</script>");
	assert.match(doc, /script-src 'none'/);
	assert.match(doc, /connect-src 'none'/);
	assert.match(doc, /form-action 'none'/);
	assert.equal(doc.includes("</style><script>"), false);
	assert.ok(doc.indexOf("Content-Security-Policy") < doc.indexOf("<div>safe"));
	assert.ok(finale.documentHtml("", "@media (width < 900px) { .title { color:red; } }").includes("width < 900px"));
});
test("ending settings survive reopening and unrelated saves without changing collected data", t => {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-finale-")));
	let store = new Store(root);
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	const key = store.meta("overlayKey"), created = store.meta("createdAt");
	store.saveSettings({ finale: { blocks: { footer: { enabled: false, text: "Сохраняется" } }, html: "<div>Custom</div>", css: ".x { color:red }" }, summaryWidth: 79 });
	store.saveSettings({ finale: { mode: "custom" } });
	store.saveSettings({ accent: "#123456", streaks: { scale: 115 } });
	assert.throws(() => store.saveSettings({ finale: { css: "a".repeat(200001) } }));
	store.close(); store = new Store(root);
	const s = store.settings();
	assert.equal(s.finale.blocks.footer.text, "Сохраняется");
	assert.equal(s.finale.blocks.footer.enabled, false);
	assert.equal(s.finale.html, "<div>Custom</div>");
	assert.equal(s.finale.mode, "custom"); assert.equal(s.summaryWidth, 79);
	assert.equal(store.meta("overlayKey"), key); assert.equal(store.meta("createdAt"), created);
});
test("standalone ending uses only saved settings and still follows OBS build negotiation", async t => {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-finale-"))),
		store = new Store(root), overlay = new Overlay({ store, engine: new Engine(store), port: 0 });
	await overlay.start();
	t.after(async () => { await overlay.close(); store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	store.saveSettings({ finale: { blocks: { title: { text: "Тестовое спасибо" } } } });
	overlay.showFinale();
	assert.equal(overlay.output.cards.length, 0);
	assert.equal(overlay.output.style.finale.blocks.title.text, "Тестовое спасибо");
	const base = overlay.url().split("/overlay")[0], headers = { Authorization: "Bearer " + store.meta("overlayKey") };
	const old = await (await fetch(base + "/state?client=old&build=stale", { headers })).json();
	assert.equal(old.reload, true); assert.equal(old.output, undefined);
	assert.equal((await fetch(base + "/finale.js")).status, 200);
	assert.match((await fetch(base + "/overlay")).headers.get("content-security-policy"), /frame-src about:/);
	store.saveSettings({ finale: { enabled: false } });
	assert.throws(() => overlay.showFinale(), /выключен/);
	store.saveSettings({ finale: { enabled: true, mode: "custom" } });
	assert.throws(() => overlay.showFinale(), /Добавьте HTML/);
});
