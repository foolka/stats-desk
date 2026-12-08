const assert = require("node:assert/strict"), path = require("node:path");

// Exercise the installed IPC path with a live fixture, never a Twitch connection.
module.exports = async function ({ app, page, source, output: artifacts }) {
	const button = page.locator("#live-summary");
	assert.equal(await button.isDisabled(), true);
	const saved = await page.evaluate(async () => (await desk.call("state")).value.settings);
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
		const e = globalThis.liveSummaryTestEngine;
		e.online({ id: "ui-live-stream", started: Date.now() - 60000, title: "Текущий эфир · проверка кнопки" });
		e.store.addCount(e.current.sessionId, "200", "messages", 7);
		e.store.user({ id: e.store.meta("channel").id, login: "owner_renamed", name: "OWNER_HIDDEN_FROM_PRESENCE" });
		e.store.addCount(e.current.sessionId, e.store.meta("channel").id, "presence", 60000);
		e.store.addCount(e.current.sessionId, "200", "presence", 600);
	});
	await page.evaluate(() => refresh());
	await page.waitForFunction(() => !document.getElementById("live-summary").disabled);
	await page.evaluate(() => desk.call("settings", {
		blocks: ["summary", "messages", "presence", "words", "emotes", "followers", "gifts", "raidsIn"],
		blockOrder: ["gifts", "followers", "messages", "raidsIn", "summary", "words", "presence", "emotes"],
	}));
	await page.locator('[data-tab="overview"]').click();
	const historical = await page.evaluate(async () => (await desk.call("state")).value.report.sessions.find(s => s.ended)?.id);
	await page.locator("#session").selectOption(historical);
	await button.click();
	await source.waitForFunction(() => output?.title === "Текущий эфир · проверка кнопки");
	assert.deepEqual(await source.evaluate(() => output.cards.map(c => c.key)), ["messages", "summary", "words", "presence", "emotes"]);
	assert.equal(await source.evaluate(() => output.cards.find(c => c.key === "summary").rows[0].value), 7);
	assert.deepEqual(await source.evaluate(() => output.cards.find(c => c.key === "presence").rows.map(r => r.value)), ["10 мин"]);
	assert.equal(await source.evaluate(() => output.cards.find(c => c.key === "presence").rows.some(r => r.name === "OWNER_HIDDEN_FROM_PRESENCE")), false);
	assert.equal(await page.evaluate(async () => (await desk.call("state")).value.report.users.some(u => u.name === "OWNER_HIDDEN_FROM_PRESENCE")), true);
	assert.equal(await page.locator("#session").inputValue(), historical);
	assert.equal(await button.getAttribute("aria-pressed"), "true");
	await source.waitForFunction(() => [...document.querySelectorAll(".stat-card")].filter(el => !el.hidden && getComputedStyle(el).visibility === "visible").length === 3, null, { timeout: 9000 });
	await source.screenshot({ path: path.join(artifacts, "live-summary-packed-1920.png"), omitBackground: true });
	await button.click();
	await source.waitForFunction(() => !output);
	assert.equal(await source.locator("#shade").isVisible(), false);
	await page.locator("#from").fill("2000-01-01");
	await page.locator("#to").fill("2000-01-02");
	await button.click();
	await source.waitForFunction(() => output?.title === "Текущий эфир · проверка кнопки");
	assert.equal(await source.evaluate(() => output.cards.find(c => c.key === "summary").rows[0].value), 7);
	await button.click();
	await source.waitForFunction(() => !output);
	await page.locator("#clear-filter").click();

	// Long forms scroll independently, and neither toggle saves nor replaces a draft.
	await page.locator('[data-tab="finale"]').click();
	await page.locator('[name="titleText"]').fill("НЕСОХРАНЁННЫЙ ТЕКСТ");
	await page.locator(".b-main").evaluate(el => { el.scrollTop = el.scrollHeight; });
	for (const width of [1500, 1000, 960]) {
		await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, width === 1500 ? 1000 : 680), width);
		await page.waitForTimeout(100);
		const box = await button.boundingBox();
		assert.ok(box.y >= 52 && box.y + box.height <= 133 && box.height >= 50);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
		assert.equal(await button.evaluate(el => el.scrollWidth > el.clientWidth), false);
		await page.screenshot({ path: path.join(artifacts, `live-summary-${width}.png`) });
	}
	await button.click();
	await source.waitForFunction(() => output?.title === "Текущий эфир · проверка кнопки");
	assert.equal(await page.locator('[name="titleText"]').inputValue(), "НЕСОХРАНЁННЫЙ ТЕКСТ");
	assert.notEqual(await page.evaluate(async () => (await desk.call("state")).value.settings.finale.titleText), "НЕСОХРАНЁННЫЙ ТЕКСТ");
	await app.evaluate(() => globalThis.liveSummaryTestEngine.disconnect());
	await page.evaluate(() => refresh());
	assert.equal(await button.isEnabled(), true);
	await button.click();
	await source.waitForFunction(() => !output);
	await page.waitForFunction(() => document.getElementById("live-summary").disabled);
	assert.equal(await page.locator('[name="titleText"]').inputValue(), "НЕСОХРАНЁННЫЙ ТЕКСТ");
	await page.locator('[data-tab="overview"]').click();
	await page.locator("#modal-ok").click();
	for (const tab of ["users", "words", "raids", "followers", "gifts", "streaks", "roles", "overlay", "finale", "connect", "settings", "history"]) {
		await page.locator(`[data-tab="${tab}"]`).click();
		await page.locator(".b-main").evaluate(el => { el.scrollTop = el.scrollHeight; });
		assert.equal(await button.isVisible(), true);
		assert.ok((await button.boundingBox()).y < 100);
	}
	await page.evaluate(() => desk.call("showFinale"));
	await page.evaluate(() => refresh());
	await page.waitForFunction(() => !document.getElementById("live-summary").disabled);
	await source.locator("#finale").waitFor();
	await button.click();
	await source.waitForFunction(() => !output);
	await page.evaluate(settings => desk.call("settings", settings), saved);
	await app.evaluate(() => { globalThis.liveSummaryTestEngine.offline(); delete globalThis.liveSummaryTestEngine; });
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1000));
	console.log("Live summary: current stream only, packed blocks, fixed button, offline stop and preserved drafts passed");
};
