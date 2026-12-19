const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const templates = require("../overlay/templates.js");
const { Store } = require("../core/store.cjs");
const { Overlay } = require("../core/overlay.cjs");
const model = require("../core/model.cjs");

// Capture the same srcdoc that Electron and OBS attach to a sandboxed frame.
function host() {
	return {
		ownerDocument: { createElement: name => ({ name, setAttribute(key, value) { this[key] = value; } }) },
		replaceChildren(element) { this.firstElementChild = element; },
	};
}
const custom = html => ({ mode: "custom", html, css: "" });

test("board fields are escaped once, values are not interpreted as template code", () => {
	const target = host();
	const style = model.settings({ streaks: { template: custom('{{title}} {{#rows}}{{rank}} {{name}} {{value}} <img src="{{avatar}}">{{/rows}}') } }).streaks;
	const rows = templates.rows([
		{ name: '{{rank}} <b>"&"', value: 0, avatar: "https://example.invalid/face" },
		{ name: "B", value: "-1250%" },
	]);
	templates.render(target, "board", style, { title: "<x>", rows });
	const frame = target.firstElementChild;
	assert.equal(frame.sandbox, "");
	assert.equal(frame.referrerpolicy, "no-referrer");
	assert.match(frame.srcdoc, /&lt;x&gt; 1 \{\{rank\}\} &lt;b&gt;&quot;&amp;&quot; 0 <img src="">2 B -1250%/);
	assert.match(frame.srcdoc, /img-src data:;/);
	const avatar = "https://static-cdn.jtvnw.net/picture.png";
	assert.equal(templates.rows([{ avatar }])[0].avatar, avatar);
	assert.equal(templates.rows([{ avatar }], false)[0].avatar, "");
	assert.equal(templates.rows(Array(11).fill({ streak: 15 })).length, 10);
	assert.equal(templates.rows([{ streak: 15 }])[0].value, "15");
});

test("page loop keeps block scope, empty states and late joins on their own timeline", () => {
	const target = host();
	const style = model.settings({ summaryTemplate: custom("{{title}} {{page}}/{{pages}} {{#blocks}}{{index}} {{block}} {{empty}}{{#rows}}{{rank}} {{name}} {{value}}{{/rows}}{{/blocks}}") });
	templates.summary(target, style, "Стрим", [
		{ title: "Слова", rows: [] }, { title: "Топ", rows: [{ name: "User", value: 42 }] },
	], 2, 3, 1700);
	const code = target.firstElementChild.srcdoc;
	assert.match(code, /Стрим 2\/3/);
	assert.match(code, /-1700ms">1 Слова Пока нет данных/);
	assert.match(code, /1300ms">2 Топ 1 User 42/);
	assert.equal(templates.finale("{{title}} {{stamp}}", { title: { enabled: true, text: "<title>" }, stamp: { enabled: false, text: "SECRET" } }), "&lt;title&gt; ");
});

test("malformed loops, misplaced variables and empty active templates raise useful errors", () => {
	for (const html of ["{{#blocks}}", "{{/rows}}", "{{#rows}}{{/rows}}", "{{name}}", "", "{{#blocks}}{{#rows}}{{/blocks}}{{/rows}}"])
		assert.ok(templates.problem(custom(html), "summary"));
	assert.equal(templates.problem(custom("<div>{{title}}</div>"), "board"), "");
	assert.equal(templates.problem({ mode: "template", html: "{{#rows}}" }, "board"), "");
	assert.equal(templates.settings({ css: "x".repeat(50000) }).css.length, templates.LIMIT);
});

test("app restart preserves independent drafts, failed edits cannot replace them or send inactive styles", t => {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-design-")));
	let store = new Store(root);
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	const saved = store.saveSettings({
		summaryTemplate: custom("recap {{title}}"),
		streaks: { template: custom("visits {{count}}") },
		commands: [{ trigger: "!игра", board: { command: "!топ", template: custom("game {{command}}") } }],
	});
	assert.throws(() => store.saveSettings({ summaryTemplate: custom("{{#blocks}}") }), /blocks/);
	assert.throws(() => store.saveSettings({ streaks: { template: custom("{{rank}}") } }), /rank/);
	store.saveSettings({ summaryTemplate: { mode: "template" }, streaks: { duration: 45 } });
	store.close();
	store = new Store(root);
	const s = store.settings(), overlay = new Overlay({ store, engine: { streaks: () => [] } });
	assert.equal(s.summaryTemplate.html, saved.summaryTemplate.html);
	assert.equal(s.summaryTemplate.mode, "template");
	assert.equal(overlay.summaryStyle().summaryTemplate, undefined);
	assert.equal(s.streaks.template.html, saved.streaks.template.html);
	assert.equal(s.commands[0].board.template.html, saved.commands[0].board.template.html);
	overlay.showStreaks();
	assert.equal(overlay.streakOutput.style.template.html, "visits {{count}}");
	assert.equal(store.meta("settings").streaks.duration, 45);
});
