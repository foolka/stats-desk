const { _electron: electron, chromium } = require("playwright");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict");

// Exercise the chat collector, shared OBS source and editor in a disposable signed-out profile.
async function run(app, page, source, output) {
	const errors = [];
	for (const win of [page, source]) {
		win.on("pageerror", error => errors.push(error.message));
		win.setDefaultTimeout(8000);
	}
	await page.locator(".b-metric__value").first().waitFor();
	await app.evaluate(({ app }) => {
		if (!process.argv.includes("--test-mode") || app.getPath("userData") !== process.env.STATS_DESK_TEST_DATA) throw Error("Isolated profile required");
		const require = process.mainModule.require.bind(process.mainModule);
		const { Engine } = require(require("node:path").join(app.getAppPath(), "core/engine.cjs"));
		const report = Engine.prototype.report;
		Engine.prototype.report = function (...args) {
			globalThis.liveSummaryTestEngine = this;
			Engine.prototype.report = report;
			return report.apply(this, args);
		};
	});
	await page.evaluate(() => desk.call("state"));
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		engine.online({ id: "command-test", started: Date.now() - 90000, title: "Команды" });
	});
	await page.evaluate(() => refresh(true));
	await page.locator('[data-tab="overlay"]').click();
	await source.goto(await page.locator("#source-url").inputValue());
	await page.locator('[data-tab="commands"]').click();
	const field = name => page.locator('#command-form [name="' + name + '"]');
	const save = page.locator('[form="command-form"]');
	await field("trigger").fill("!хорни");
	await field("metric").selectOption("percent");
	assert.equal(await field("command").inputValue(), "!топхорни");
	await page.screenshot({ path: path.join(output, "commands-top.png") });
	await field("cooldown").fill("0");
	await field("title").fill("Хорни за стрим");
	await field("direction").selectOption("asc");
	await field("scale").fill("70");
	await field("scale").blur();
	const board = page.locator("#streak-board");
	await board.focus();
	const x = Number(await field("x").inputValue());
	await board.press("ArrowLeft");
	assert.equal(Number(await field("x").inputValue()), x - 1);
	await page.screenshot({ path: path.join(output, "commands-editor.png") });
	await save.click();
	await page.locator('#tracked option[value="!хорни"]').waitFor({ state: "attached" });
	await page.locator("#new-command").click();
	await field("trigger").fill("!кусь");
	assert.ok(!await field("bots").isVisible());
	await save.click();
	await page.locator('#tracked option[value="!кусь"]').waitFor({ state: "attached" });
	await page.locator("#new-command").click();
	await field("trigger").fill("!кубики");
	await field("metric").selectOption("number");
	assert.equal(await board.locator(".streak-board__value").first().innerText().then(text => text.replace(/\s/g, "")), "1250");
	await save.click();
	await page.locator('#tracked option[value="!кубики"]').waitFor({ state: "attached" });
	// A read must not feed back into desk:changed, even when the form is clean and unfocused.
	await page.waitForTimeout(750);
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		const rows = engine.commandRows;
		globalThis.rankReads = 0;
		engine.commandRows = function (rule) {
			globalThis.rankReads++;
			return rows.call(this, rule);
		};
	});
	const stable = await page.evaluate(async () => {
		const form = document.getElementById("command-form");
		const firstRow = form.querySelector(".streak-board__row");
		let changes = 0;
		const stop = desk.onChanged(() => changes++);
		await desk.call("commandRows", "!кубики");
		await refresh();
		await refresh();
		await new Promise(resolve => setTimeout(resolve, 1200));
		stop();
		return { changes, form: form.isConnected, row: firstRow.isConnected };
	});
	assert.deepEqual({ ...stable, reads: await app.evaluate(() => globalThis.rankReads) },
		{ changes: 0, form: true, row: true, reads: 1 });
	const editor = await page.locator("#command-form").elementHandle();
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		const owner = engine.store.meta("channel").id;
		let seq = 0;
		const send = (login, text, id = login, time = Date.now()) => {
			const msg = "command-fixture-" + ++seq;
			engine.ingest("channel.chat.message", {
				broadcaster_user_id: owner, chatter_user_login: login, chatter_user_id: id,
				chatter_user_name: login, message_id: msg, message: { text },
			}, msg, time);
		};
		send("missed", "!хорни", "missed", Date.now() - 30000);
		for (let i = 0; i < 11; i++) {
			const name = "long_viewer_login_test_" + i;
			send(name, "!хорни");
			send("streamelements", "@" + name + ", " + (90 - i) + "%");
			send(name, "!кусь @test");
			send(name, "!обнять @test");
		}
		send("viewer19", "!кубики");
		send("streamelements", "@viewer19, выпало 1 250, шанс 5%");
		send("visitor", "!топхорни");
	});
	await source.locator("#streaks").waitFor();
	await source.waitForTimeout(900);
	assert.equal(await source.locator(".streak-board__row").count(), 10);
	assert.equal(await source.locator(".streak-board__value").first().innerText(), "80%");
	assert.equal(await source.locator("#streaks").evaluate(el => el.offsetLeft), x - 1);
	await source.screenshot({ path: path.join(output, "command-board.png"), omitBackground: true });
	await page.locator(".b-command__warning").first().waitFor();
	await board.locator(".streak-board__value").first().filter({ hasText: /1\s?250/ }).waitFor();
	assert.ok(await editor.evaluate(form => form.isConnected));
	assert.match(await page.locator("#preview-note").textContent(), /Результаты зрителей/);
	assert.match(await page.locator("#command-status").textContent(), /!хорни/);
	await page.locator("#hide-command").click();
	await source.locator("#streaks").waitFor({ state: "hidden" });
	await page.locator("#show-command").click();
	await source.locator("#streaks").waitFor();
	assert.equal((await source.locator(".streak-board__value").first().innerText()).replace(/\s/g, ""), "1250");
	await page.locator("#hide-command").click();
	await source.locator("#streaks").waitFor({ state: "hidden" });
	await page.locator('[data-tab="overlay"]').click();
	await page.locator("#session").selectOption({ index: 1 });
	await page.locator(".board--preview").waitFor();
	for (const input of await page.locator('[name="block"]').all()) await input.uncheck();
	await page.locator(".b-template__empty").filter({ hasText: "Нет выбранных блоков" }).waitFor();
	await page.locator('#overlay-form [name="summaryWidth"]').fill("55");
	await page.locator('#overlay-form [name="fontSize"]').fill("48");
	await page.locator('#overlay-form [type="submit"]').click();
	await page.waitForFunction(() => !StatsUnsaved.changes().length);
	for (const [trigger, limit] of [["!хорни", 10], ["!кусь", 6], ["!обнять", 1]]) {
		await page.locator("#add-command-block").click();
		await page.locator("#block-tracker").selectOption(trigger === "!обнять" ? "" : trigger);
		if (trigger === "!обнять") await page.locator("#block-trigger").fill(trigger);
		await page.locator("#block-title").fill("Итоги " + trigger);
		await page.locator("#block-limit").fill(String(limit));
		await page.locator("#modal-ok").click();
		await page.locator('[data-edit-command="' + trigger + '"]').waitFor();
	}
	await page.locator("#preview-summary").click();
	await page.locator(".board--preview .stat-card").nth(2).waitFor();
	assert.equal(await source.locator("#board").isVisible(), false);
	// Compare unscaled layout metrics to the live browser source, including the dense top ten.
	const layout = root => root.locator(".stat-card").evaluateAll(cards => cards.map(card => ({
		title: card.querySelector(".stat-card__title").textContent,
		width: card.offsetWidth,
		rows: [...card.querySelectorAll(".stat-card__row")].map(row => [
			row.offsetHeight, getComputedStyle(row.querySelector(".stat-card__name")).fontSize,
		]),
	})));
	const draft = await layout(page);
	await page.locator("#live-summary").click();
	await source.locator(".stat-card").first().waitFor();
	await source.waitForTimeout(7150);
	assert.deepEqual(draft, await layout(source));
	assert.deepEqual(await source.locator(".stat-card").evaluateAll(cards => cards.map(c => c.querySelectorAll(".stat-card__row").length)), [10, 6, 1]);
	await source.screenshot({ path: path.join(output, "commands-summary.png"), omitBackground: true });
	assert.ok(await source.locator(".stat-card__name").evaluateAll(names => names.every(el =>
		el.scrollWidth <= el.clientWidth + 1 && el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))));
	assert.deepEqual(await source.locator(".stat-card").evaluateAll(cards => cards.filter(card =>
		card.scrollHeight > card.clientHeight || [...card.querySelectorAll(".stat-card__row")].some(row =>
			row.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom || row.scrollWidth > row.clientWidth)
	).map(c => c.innerText)), []);
	await page.locator("#live-summary").click();
	await page.locator("#session").selectOption({ index: 2 });
	await page.locator(".b-template__empty").filter({ hasText: "нет данных для выбранных блоков" }).waitFor();
	await page.locator("#session").selectOption({ index: 1 });
	await page.locator(".board--preview .stat-card").nth(2).waitFor();
	await page.locator('[data-edit-command="!кусь"]').click();
	await page.locator("#block-title").fill("Кусь за эфир");
	await page.locator("#modal-ok").click();
	await page.getByText("Кусь за эфир", { exact: false }).first().waitFor();
	await page.locator('[data-drop-command="!кусь"]').click();
	await page.locator("#modal-ok").click();
	await page.locator('[data-drop-command="!кусь"]').waitFor({ state: "detached" });
	await page.locator('[data-tab="commands"]').click();
	await page.locator("#tracked").selectOption("!хорни");
	await page.locator("#show-command").click();
	await source.locator("#streaks").waitFor();
	await page.locator("#delete-command").click();
	await page.locator("#modal-ok").click();
	await source.locator("#streaks").waitFor({ state: "hidden" });
	assert.deepEqual(errors, []);
	console.log("Commands: editor, timed board, diagnostics, custom summary, responsive 10/6/1 rows and deletion passed");
}

// Never connect these fixtures to the user's normal profile or OBS.
async function main() {
	const output = path.join(__dirname, "../artifacts");
	fs.mkdirSync(output, { recursive: true });
	const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-commands-ui-")));
	const executablePath = process.env.STATS_TEST_EXE;
	let app, browser;
	try {
		app = await electron.launch({
			...(executablePath ? { executablePath, args: ["--test-mode"] } : { args: [path.resolve(__dirname, ".."), "--test-mode"] }),
			env: { ...process.env, STATS_DESK_TEST_DATA: profile },
		});
		browser = await chromium.launch({ channel: "chrome" });
		await run(app, await app.firstWindow(), await browser.newPage({ viewport: { width: 1920, height: 1080 } }), output);
	} catch (e) {
		const page = app?.windows()[0];
		if (page) {
			console.log("Toast:", await page.locator("#toast").textContent());
			await page.screenshot({ path: path.join(output, "command-error.png") });
		}
		throw e;
	} finally {
		await browser?.close();
		await app?.close();
	}
}
main().catch(e => { console.error(e); process.exitCode = 1; });
