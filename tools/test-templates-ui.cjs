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
	const tab = name => page.locator('[data-tab="' + name + '"]').click();
	const order = page.locator("[data-block-key]");
	const custom = page.locator('[data-design="custom"]');
	const save = page.locator("#save-overlay");
	const html = page.locator('[name="html"]');
	const clean = () => page.waitForFunction(() => !StatsUnsaved.changes().length);
	const mini = page.frameLocator(".b-template__scene iframe");
	const preview = page.locator(".b-template__preview");
	// Both the position canvas and HTML editor must keep their live documents on status ticks.
	const stablePreview = async () => {
		await clean();
		await page.waitForFunction(() => !pending && document.querySelector("#streak-board iframe") &&
			document.querySelector(".b-template__scene iframe"));
		await page.locator("#streak-board").focus();
		const frames = await page.locator("#streak-board iframe, .b-template__scene iframe").elementHandles();
		assert.equal(frames.length, 2);
		const loads = await page.evaluate(async () => {
			let total = 0;
			for (const frame of document.querySelectorAll("#streak-board iframe, .b-template__scene iframe"))
				frame.addEventListener("load", () => total++);
			await refresh();
			await refresh();
			await new Promise(resolve => setTimeout(resolve, 1100));
			return total;
		});
		for (const frame of frames) assert.ok(await frame.evaluate(el => el.isConnected));
		assert.equal(loads, 0);
	};
	const shot = name => page.screenshot({ path: path.join(output, "template-" + name + ".png") });
	const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
	await page.evaluate(() => {
		Object.defineProperty(navigator.clipboard, "writeText", { value: async text => { window.testPrompt = text; } });
	});
	await size(1380, 960);
	await page.waitForFunction(() => !pending && document.querySelector("#block-order") && innerWidth >= 1300);
	await page.locator("#save-overlay").focus();
	// Read both drag endpoints from one settled layout after the source connection refresh.
	await page.waitForTimeout(650);
	// Count actual reports, including any hidden work by the status refresh.
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		const report = engine.report;
		globalThis.testReports = [];
		engine.report = function (query) {
			globalThis.testReports.push(query?.sessionId);
			return report.call(this, query);
		};
	});
	const reports = () => app.evaluate(() => globalThis.testReports);
	const placeholder = preview.locator(".b-template__empty").filter({ hasText: "Выберите один эфир" });
	await placeholder.waitFor();
	await page.evaluate(async () => {
		await refresh();
		await refresh(true);
	});
	await page.locator('[data-preview-data="sample"]').click();
	await preview.locator(".stat-card").first().waitFor();
	await page.locator('[data-preview-data="period"]').click();
	await placeholder.waitFor();
	await page.locator("#from").fill("2025-01-01");
	await page.waitForFunction(() => !pending && document.querySelector("#session").value === "all");
	await placeholder.waitFor();
	assert.deepEqual(await reports(), []);
	const session = await page.locator("#session option").nth(2).getAttribute("value");
	await page.evaluate(() => {
		window.previewEvents = 0;
		window.stopCounting = desk.onChanged(() => window.previewEvents++);
	});
	await page.locator("#session").selectOption(session);
	await preview.locator(".board__heading").filter({ hasText: "Вечер приключений" }).waitFor();
	const initialBoard = await preview.locator(".board--preview").elementHandle();
	await page.evaluate(async () => {
		await refresh();
		await refresh();
	});
	await page.waitForTimeout(1150);
	assert.equal(await page.evaluate(() => {
		window.stopCounting();
		return window.previewEvents;
	}), 0);
	assert.equal(await initialBoard.evaluate(el => el.isConnected), true);
	assert.deepEqual(await reports(), [session]);
	await page.evaluate(() => refresh(true));
	await preview.locator(".stat-card").first().waitFor();
	assert.deepEqual(await reports(), [session]);
	await page.locator("#refresh").click();
	await page.waitForFunction(() => !pending && document.querySelector(".board--preview .stat-card"));
	assert.deepEqual(await reports(), [session, session]);
	await page.locator("#save-overlay").focus();
	await order.first().scrollIntoViewIfNeeded();
	const first = await order.first().getAttribute("data-block-key");
	const [start, end] = await order.evaluateAll(rows => [
		rows[0].querySelector(".b-block-order__grip").getBoundingClientRect().toJSON(),
		rows[3].getBoundingClientRect().toJSON(),
	]);
	await page.mouse.move(start.x + 12, start.y + 18);
	await page.mouse.down();
	await page.mouse.move(end.x + 15, end.y + end.height - 4, { steps: 12 });
	await page.mouse.up();
	assert.equal(await order.nth(3).getAttribute("data-block-key"), first);
	assert.ok(await order.first().locator('[data-block-move="-1"]').isDisabled());
	assert.equal(await order.nth(3).locator(".b-block-order__number").textContent(), "4");
	assert.ok(await page.evaluate(() => StatsUnsaved.changes().some(c => c.label === "Порядок блоков")));
	await shot("order");
	// The built-in preview uses the same native sizes and draft order without starting OBS.
	await page.locator("#preview-summary").click();
	const local = preview.locator(".board--preview");
	await local.locator(".stat-card").first().waitFor();
	assert.equal(await local.locator(".stat-card:visible").count(), 3);
	assert.equal(await local.locator(".stat-card__title").first().textContent(), "Самые разговорчивые");
	assert.equal(await html.isVisible(), false);
	assert.equal(await page.locator("[data-copy-prompt]").isVisible(), false);
	assert.equal(await source.locator("#board").isVisible(), false);
	assert.equal((await page.evaluate(async () => (await desk.call("state")).value)).settings.blockOrder[0], first);
	await shot("built-in");
	const width = page.locator('#overlay-form [name="summaryWidth"]');
	const oldWidth = await width.inputValue();
	await width.fill("60");
	await page.waitForFunction(() => document.querySelector(".board--preview")?.offsetWidth === 1152);
	await width.fill(oldWidth);
	await page.locator('[data-page="1"]').click();
	assert.match(await local.locator(".board__page").textContent(), /^2 \//);
	await page.locator('[data-preview-data="sample"]').click();
	assert.match(await local.locator(".stat-card__name").first().textContent(), /Зритель 1/);
	await page.locator('[data-preview-data="period"]').click();
	await size(1000, 720);
	await page.locator("#preview-summary").click();
	await page.waitForFunction(() => innerWidth <= 1000);
	assert.ok(await page.locator(".b-main").evaluate(el => el.scrollWidth <= el.clientWidth));
	await shot("built-in-small");
	await size(1380, 960);
	await custom.click();
	await mini.locator(".stats-block").first().waitFor();
	const previewFrame = await preview.locator("iframe").elementHandle();
	await page.evaluate(() => refresh());
	assert.ok(await previewFrame.evaluate(el => el.isConnected));
	assert.equal(await local.count(), 0);
	await page.locator("[data-copy-prompt]").click();
	assert.match(await page.evaluate(() => window.testPrompt), /1920 × 1080[\s\S]*\{\{#blocks\}\}/);
	await page.locator('[data-page="1"]').click();
	await mini.locator(".b-recap__page").filter({ hasText: "2 /" }).waitFor();
	await page.locator("[data-variables]").click();
	await html.focus();
	await html.press("Control+End");
	await page.locator('[data-token="page"]').click();
	assert.ok((await html.inputValue()).endsWith("{{page}}"));
	await page.locator("[data-variables]").click();
	const example = (await html.inputValue()).slice(0, -8);
	await html.fill("{{#blocks}}");
	assert.ok(await html.evaluate(el => !el.checkValidity()));
	await html.fill(example);
	await preview.evaluate(el => el.scrollIntoView({ block: "center" }));
	await shot("summary");
	assert.ok(await save.evaluate(el => el.getBoundingClientRect().top > 0 && el.getBoundingClientRect().bottom < innerHeight));
	await save.click();
	await clean();
	await tab("overview");
	await tab("overlay");
	assert.equal(await order.nth(3).getAttribute("data-block-key"), first);
	assert.equal(await html.inputValue(), example);
	await page.locator("#show-overlay").click();
	const recap = source.frameLocator("#summary-custom iframe");
	await recap.locator(".stats-block").first().waitFor();
	assert.equal(await source.locator("#board").isVisible(), false);
	assert.equal(await source.locator("#summary-custom iframe").getAttribute("sandbox"), "");
	assert.equal(await recap.locator(".stats-block").count(), 3);
	assert.equal(await recap.locator(".stats-block").last().evaluate(el => getComputedStyle(el).opacity), "0");
	await source.waitForTimeout(7050);
	assert.equal(await recap.locator(".stats-block").last().evaluate(el => getComputedStyle(el).opacity), "1");
	await source.screenshot({ path: path.join(output, "template-recap-obs.png"), omitBackground: true });
	await recap.locator(".b-recap__page").filter({ hasText: "2 /" }).waitFor();
	await page.locator("#hide-overlay").click();
	await source.locator("#summary-custom iframe").waitFor({ state: "detached" });
	await tab("streaks");
	await custom.click();
	await page.locator('[form="streaks-form"]').click();
	await page.waitForFunction(() => !pending && state.settings.streaks.template.mode === "custom");
	await mini.locator(".b-rank").first().waitFor();
	await stablePreview();
	const title = page.locator('#streaks-form [name="title"]');
	const savedTitle = await title.inputValue();
	const streakForm = await page.locator("#streaks-form").elementHandle();
	await title.fill("Черновик редактора");
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		engine.ingest("channel.chat.notification", {
			broadcaster_user_id: engine.store.meta("channel").id, notice_type: "watch_streak",
			watch_streak: { streak_count: 54321 }, message_id: "new-streak",
			chatter_user_id: "incoming", chatter_user_login: "newleader", chatter_user_name: "NewLeader",
		}, "new-streak", Date.now());
	});
	await mini.locator(".b-rank").first().filter({ hasText: "NewLeader" }).waitFor();
	await page.locator("#streak-history").getByText("NewLeader", { exact: true }).first().waitFor();
	assert.ok(await streakForm.evaluate(el => el.isConnected));
	assert.equal(await title.inputValue(), "Черновик редактора");
	await title.fill(savedTitle);
	await clean();
	await preview.evaluate(el => el.scrollIntoView({ block: "center" }));
	await shot("streak");
	await size(1000, 720);
	await preview.evaluate(el => el.scrollIntoView({ block: "center" }));
	assert.ok(await page.locator(".b-main").evaluate(el => el.clientWidth >= el.scrollWidth));
	await shot("small");
	await page.locator("[data-copy-prompt]").click();
	assert.match(await page.evaluate(() => window.testPrompt), /серий посещения/);
	const streak = source.frameLocator("#streaks iframe");
	await html.fill((await html.inputValue()) + '<script>window.bad=true</script><img src="https://invalid.example/blocked">');
	let leaks = 0;
	await source.route("https://invalid.example/**", route => { leaks++; return route.abort(); });
	// Supply a delayed Twitch image to the browser only; never request a real user profile.
	const avatar = "https://static-cdn.jtvnw.net/stats-test-avatar.png";
	await source.route(url => url.pathname === "/state", async route => {
		const response = await route.fetch(), json = await response.json();
		if (json.streaks?.rows.length) json.streaks.rows[0].avatar = avatar;
		await route.fulfill({ json });
	});
	let requests = 0;
	await source.route(avatar, async route => {
		requests++;
		await source.waitForTimeout(1500);
		await route.fulfill({ path: path.join(__dirname, "../assets/icon.png"), contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" } });
	});
	for (let i = 0; i < 2; i++) {
		await page.locator("#show-streaks").click();
		await streak.locator(".b-rank").first().waitFor();
		if (!i) assert.equal(await streak.locator(".b-rank__image").first().getAttribute("src"), "");
		const image = streak.locator('.b-rank__image[src^="data:image/png"]').first();
		await image.waitFor();
		await image.evaluate(el => el.decode());
		assert.equal(requests, 1);
		assert.ok(await image.evaluate(el => el.naturalWidth > 0 && el.clientWidth > 0));
		await source.waitForTimeout(900);
		assert.equal(await streak.locator(".b-rank").count(), 10);
		assert.equal(await streak.locator("body").evaluate(() => window.bad === true), false);
		assert.equal(await source.locator("#streaks iframe").evaluate(el => el.contentDocument === null && el.getBoundingClientRect().width > 300), true);
		assert.equal(leaks, 0);
		await page.locator("#hide-streaks").click();
		await source.locator("#streaks").waitFor({ state: "hidden" });
	}
	await source.unrouteAll({ behavior: "wait" });
	await page.locator('[data-design="template"]').click();
	await page.locator("#show-streaks").click();
	await source.locator(".streak-board__row").first().waitFor();
	await page.locator("#hide-streaks").click();
	await tab("commands");
	await page.locator('[name="trigger"]').fill("!игра");
	await custom.click();
	await html.fill('<div class="result">{{command}} {{#rows}}{{rank}} {{name}} {{value}}{{/rows}}</div>');
	await page.locator('[form="command-form"]').click();
	await page.locator('#tracked option[value="!игра"]').waitFor({ state: "attached" });
	await mini.locator(".result").waitFor();
	await stablePreview();
	await app.evaluate(() => {
		const engine = globalThis.liveSummaryTestEngine;
		engine.ingest("channel.chat.message", {
			broadcaster_user_id: engine.store.meta("channel").id, chatter_user_login: "player", chatter_user_id: "456",
			chatter_user_name: "Player", message_id: "play1", message: { text: "!игра" },
		}, "play1", Date.now());
	});
	await mini.locator(".result").filter({ hasText: "Player 1" }).waitFor();
	await stablePreview();
	await page.locator("#show-command").click();
	await streak.locator(".result").waitFor();
	assert.match(await streak.locator(".result").textContent(), /!игра 1 Player 1/);
	await page.locator("#hide-command").click();
	await tab("streaks");
	assert.equal(await page.locator('[name="design"]').inputValue(), "template");
	await custom.click();
	assert.ok((await html.inputValue()).includes("b-rank"));
	await page.locator('[data-design="template"]').click();
	await clean();
	await tab("finale");
	await page.locator('[data-finale-mode="custom"]').click();
	await page.locator("[data-example]").click();
	await page.frameLocator("#finale-preview-panel iframe").locator(".b-goodbye__title").waitFor();
	await page.locator("#finale-show").click();
	await source.frameLocator("#finale iframe").locator(".b-goodbye__title").filter({ hasText: "СПАСИБО" }).waitFor();
	assert.deepEqual(errors, []);
	console.log("Templates: pointer ordering, save, prompt, variables, preview, OBS pages, sandbox, repeat, modes, independent command, finale passed");
}

// Never connect these fixtures to the user's normal profile or OBS.
async function main() {
	const output = path.join(__dirname, "../artifacts");
	fs.mkdirSync(output, { recursive: true });
	const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-templates-ui-")));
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
			await page.screenshot({ path: path.join(output, "template-error.png") });
		}
		throw e;
	} finally {
		await browser?.close();
		await app?.close();
	}
}
main().catch(e => { console.error(e); process.exitCode = 1; });
