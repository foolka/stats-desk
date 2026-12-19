const { _electron: electron, chromium } = require("playwright");
const fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path"),
	assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
	output = path.join(root, "artifacts");
// All browser and Electron checks use an isolated signed-out fixture profile.
async function main() {
	fs.mkdirSync(output, { recursive: true });
	const profile = fs.realpathSync.native(
		fs.mkdtempSync(path.join(os.tmpdir(), "stats-ui-")),
	);
	let app, browser;
	try {
		const executablePath = process.env.STATS_TEST_EXE;
		app = await electron.launch({
			...(executablePath
				? { executablePath, args: ["--test-mode"] }
				: { args: [root, "--test-mode"] }),
			env: { ...process.env, STATS_DESK_TEST_DATA: profile },
			timeout: 45000,
		});
		const page = await app.firstWindow(),
			errors = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.locator(".b-metric__value").first().waitFor({ timeout: 20000 });
		assert.equal(await page.locator(".b-metric").count(), 4);
		assert.ok(
			Number(
				(await page.locator(".b-metric__value").first().innerText()).replace(
					/\D/g,
					"",
				),
			) > 100,
		);
		await page.screenshot({ path: path.join(output, "overview.png") });
		const windowButtons = await page.locator("[data-window]").evaluateAll((els) => els.map((el) => {
			const r = el.getBoundingClientRect();
			return { width: r.width, height: r.height, top: r.top, bottom: r.bottom };
		}));
		assert.equal(windowButtons.length, 4);
		for (const box of windowButtons) {
			assert.deepEqual(box, windowButtons[0]);
			assert.equal(box.width, 40);
			assert.equal(box.height, 36);
			assert.ok(box.top > 0 && box.bottom < 52);
		}
		await page.locator('[data-tab="words"]').click();
		const ignoredWord = await page.locator("[data-ignore-word]").first().getAttribute("data-ignore-word");
		await page.locator("[data-ignore-word]").first().click();
		await page.getByRole("button", { name: "Отмена", exact: true }).click();
		assert.equal(await page.locator(`[data-ignore-word="${ignoredWord}"]`).count(), 1);
		await page.locator(`[data-ignore-word="${ignoredWord}"]`).click();
		await page.locator("#modal-ok").click();
		await page.waitForFunction((word) => !document.querySelector(`[data-ignore-word="${word}"]`), ignoredWord);
		await page.locator('[data-tab="settings"]').click();
		assert.ok((await page.locator('[name="stopwords"]').inputValue()).includes(ignoredWord));
		await page.locator('[data-tab="overview"]').click();
		assert.equal(await page.locator(`[data-ignore-word="${ignoredWord}"]`).count(), 0);
		assert.equal(await page.locator(".b-word--featured").count(), 1);
		const filterBoxes = await page
			.locator("#from, #to, #session, #clear-filter")
			.evaluateAll((els) =>
				els.map((el) => {
					const r = el.getBoundingClientRect();
					return { bottom: r.bottom, height: r.height };
				}),
			);
		assert.ok(
			Math.max(...filterBoxes.map((r) => r.bottom)) -
				Math.min(...filterBoxes.map((r) => r.bottom)) <
				2,
		);
		assert.ok(
			Math.max(...filterBoxes.map((r) => r.height)) -
				Math.min(...filterBoxes.map((r) => r.height)) <
				2,
		);
		for (const tab of [
			"users",
			"words",
			"raids",
			"followers",
			"unfollows",
			"gifts",
			"streaks",
			"roles",
			"overlay",
			"finale",
			"connect",
			"settings",
			"history",
		]) {
			await page.locator(`[data-tab="${tab}"]`).click();
			await page.waitForTimeout(100);
			assert.ok((await page.locator("#content").innerText()).length > 10);
			assert.equal(
				await page.evaluate(
					() => document.documentElement.scrollWidth > innerWidth,
				),
				false,
				tab + " page overflow",
			);
		}
		await page.locator('[data-tab="roles"]').click();
		await page.locator("#vip-capacity").fill("100");
		await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
		await page.waitForFunction(() => document.querySelector("#vip-capacity")?.value === "100" && document.querySelector("#toast")?.textContent.includes("Лимит VIP сохранён"));
		const vipCount = await page.locator("#vip-slots-value").innerText();
		await page.locator("#roles-search").fill("no-such-vip");
		assert.equal(await page.locator("#vip-slots-value").innerText(), vipCount);
		await page.locator("#roles-search").fill("");
		await page.locator("#vip-capacity").fill("0");
		await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
		await page.locator('[data-tab="overview"]').click();
		await page.locator('[data-tab="roles"]').click();
		assert.equal(await page.locator("#vip-capacity").inputValue(), "0");
		await page.locator("#vip-capacity").fill("");
		await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
		await page.locator('[data-tab="overview"]').click();
		await page.locator('[data-tab="roles"]').click();
		assert.equal(await page.locator("#vip-capacity").inputValue(), "");
		await page.screenshot({ path: path.join(output, "roles.png") });
		const roleCount = await page.locator("[data-role-days]").count();
		await page.locator("#roles-kind").selectOption("vip");
		assert.ok((await page.locator("[data-role-days]").count()) < roleCount);
		await page.locator("#roles-search").fill("not-a-viewer");
		await page.getByText("Нет ролей с такими фильтрами").waitFor();
		assert.equal(await page.locator("[data-role-filter]").count(), 8);
		await page.locator("#roles-reset").click();
		assert.equal(await page.locator("[data-role-days]").count(), roleCount);
		await page.locator('[data-role-sort="days"]').click();
		assert.equal(
			await page
				.locator('[data-role-sort="days"]')
				.evaluate((el) => el.closest("th").getAttribute("aria-sort")),
			"ascending",
		);
		await page.locator("[data-role-days]").first().click();
		await page.locator("#role-days").fill("123");
		await page.locator("#modal-ok").click();
		await page.getByText("123 дн.", { exact: true }).waitFor();
		await page.screenshot({ path: path.join(output, "roles.png") });
		await page.locator('[data-tab="settings"]').click();
		await page
			.locator("#settings-form button[type=submit]")
			.scrollIntoViewIfNeeded();
		assert.ok(
			await page.evaluate(() => {
				const form = document.getElementById("settings-form");
				return (
					form.nextElementSibling.getBoundingClientRect().top -
						form.querySelector("button[type=submit]").getBoundingClientRect()
							.bottom >=
					24
				);
			}),
		);
		await page.screenshot({ path: path.join(output, "settings-spacing.png") });
		await page.locator('[name="excluded"]').fill("nightbot, custom_bot");
		await page.locator('[data-tab="overview"]').click();
		await page.locator("#modal").waitFor();
		await page.getByRole("button", { name: "Отмена", exact: true }).click();
		assert.equal(
			await page.locator('[name="excluded"]').inputValue(),
			"nightbot, custom_bot",
		);
		await page.locator('#settings-form button[type="submit"]').click();
		await page.waitForFunction(
			() =>
				!document.querySelector("#toast").hidden &&
				document.querySelector("#toast").textContent.includes("сохранены"),
		);
		await page.locator('[data-tab="users"]').click();
		await page.locator("#search").fill("Neon");
		assert.equal(await page.locator(".b-table__body .b-table__tr").count(), 1);
		await page.locator("#search").fill("");
		await page.locator("#sort").selectOption("presence");
		await page.locator(".b-attendance").waitFor();
		assert.match(await page.locator(".b-attendance").innerText(), /Эфиры за всё время: 6 ч/);
		for (const band of ["high", "medium", "low"]) assert.ok(await page.locator(".b-table__tr--" + band).count());
		const allTimeBand = await page.locator('[data-viewer-vip="neonplayer"]').evaluate((el) => el.closest("tr").className);
		await page.locator("#sort").selectOption("login");
		await page.locator("#search").fill("Neon");
		assert.equal(await page.locator('[data-viewer-vip="neonplayer"]').evaluate((el) => el.closest("tr").className), allTimeBand);
		assert.match(await page.locator(".b-attendance").innerText(), /Эфиры за всё время: 6 ч/);
		await page.locator("#search").fill("");
		await page.screenshot({ path: path.join(output, "viewers-all-time.png") });
		const sessionId = await page.locator("#session option").nth(1).getAttribute("value");
		await page.locator("#session").selectOption(sessionId);
		await page.locator(".b-attendance").waitFor();
		for (const band of ["high", "medium", "low"]) assert.ok(await page.locator(".b-table__tr--" + band).count());
		const firstBand = await page.locator('[data-viewer-vip="neonplayer"]').evaluate((el) => el.closest("tr").className);
		await page.locator("#sort").selectOption("login");
		await page.locator("#search").fill("Neon");
		assert.equal(await page.locator('[data-viewer-vip="neonplayer"]').evaluate((el) => el.closest("tr").className), firstBand);
		await page.locator("#search").fill("");
		await page.screenshot({ path: path.join(output, "viewers-attendance.png") });
		await page.locator("#session").selectOption("all");
		await page.waitForFunction(() => document.querySelector(".b-attendance")?.textContent.includes("Эфиры за всё время: 6 ч"));
		await page.locator("#from").fill("2020-01-01");
		await page.locator("#from").blur();
		await page.waitForFunction(() => document.querySelector(".b-attendance")?.textContent.includes("Эфиры за период: 6 ч"));
		for (const band of ["high", "medium", "low"]) assert.ok(await page.locator(".b-table__tr--" + band).count());
		await page.screenshot({ path: path.join(output, "viewers-period.png") });
		await page.locator('[data-tab="raids"]').click();
		assert.equal(await page.locator("#raid-history time").count(), 9);
		assert.equal(await page.locator("#raid-history time").evaluateAll((els) => els.every((el) => {
			const d = new Date(el.dateTime), pad = (n) => String(n).padStart(2, "0");
			return el.textContent.includes(`${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
		})), true);
		await page.screenshot({ path: path.join(output, "raids-local-time.png") });
		await require("./test-sorting-ui.cjs")({ page, app, output });
		await page.locator("#clear-filter").click();
		await page.locator('[data-tab="users"]').click();
		await page.locator('[data-viewer-vip="pixelalice"]').click();
		assert.ok((await page.locator("#toast").innerText()).includes("уже есть VIP"));
		assert.equal(await page.locator("#modal").isVisible(), false);
		await page.locator('[data-viewer-vip="lemonquest"]').click();
		assert.ok((await page.locator("#toast").innerText()).includes("модератор"));
		assert.equal(await page.locator("#modal").isVisible(), false);
		const viewer = page
			.locator("[data-viewer-vip]")
			.filter({ hasText: "RetroWave" })
			.first();
		await viewer.click();
		await page
			.getByRole("heading", { name: "Выдать VIP", exact: true })
			.waitFor();
		assert.ok(
			(await page.locator("#modal-body").innerText()).includes("@retrowave"),
		);
		await page.getByRole("button", { name: "Отмена", exact: true }).click();
		await page.locator('[data-tab="roles"]').click();
		await page.screenshot({ path: path.join(output, "roles-filters.png") });
		await app.evaluate(({ BrowserWindow }) =>
			BrowserWindow.getAllWindows()[0].setSize(1000, 720),
		);
		await page.waitForTimeout(200);
		assert.equal(
			await page.evaluate(
				() => document.documentElement.scrollWidth > innerWidth,
			),
			false,
		);
		await page.screenshot({ path: path.join(output, "roles-1000.png") });
		const compactButtons = await page.locator("[data-window]").evaluateAll((els) => els.map((el) => {
			const r = el.getBoundingClientRect(); return { width: r.width, height: r.height, top: r.top };
		}));
		for (const box of compactButtons) assert.deepEqual(box, compactButtons[0]);
		await page.locator('[data-tab="users"]').click();
		await page.locator("#session").selectOption(sessionId);
		await page.locator(".b-attendance").waitFor();
		await page.screenshot({ path: path.join(output, "viewers-1000.png") });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
		await page.locator("#session").selectOption("all");
		await app.evaluate(({ BrowserWindow }) =>
			BrowserWindow.getAllWindows()[0].setSize(1500, 1000),
		);
		await page.locator('[data-tab="overlay"]').click();
		await require("./test-summary-ui.cjs").order({ page, app, output });
		await page.locator('[name="opacity"]').fill("85");
		await page.locator("#show-overlay").click();
		const url = await page.locator("#source-url").inputValue();
		browser = await chromium.launch({ channel: "chrome", headless: true });
		const source = await browser.newPage({
			viewport: { width: 1920, height: 1080 },
		});
		source.on("pageerror", (e) => errors.push(e.message));
		await source.goto(url);
		await source.locator(".stat-card").first().waitFor();
		await source.waitForTimeout(800);
		assert.equal(await source.locator("#shade").evaluate((el) => getComputedStyle(el).opacity), "0.65");
		assert.equal(await source.locator(".stat-card").first().evaluate((el) => getComputedStyle(el).opacity), "1");
		const shadeImage = (await source.screenshot({ omitBackground: true })).toString("base64");
		const shadePixel = await app.evaluate(({ nativeImage }, data) => [...nativeImage.createFromBuffer(Buffer.from(data, "base64")).toBitmap().subarray(0, 4)], shadeImage);
		assert.ok(shadePixel[3] >= 160 && shadePixel[3] <= 170);
		assert.deepEqual(shadePixel.slice(0, 3), [0, 0, 0]);
		assert.equal(await source.locator(".stat-card").count(), 3);
		assert.equal(await source.locator(".stat-card:visible").count(), 1);
		await source.waitForTimeout(6200);
		assert.equal(await source.locator(".stat-card:visible").count(), 3);
		await source.screenshot({
			path: path.join(output, "overlay-1920.png"),
			omitBackground: true,
		});
		assert.equal(
			await source
				.locator(".stat-card")
				.evaluateAll(
					(els) =>
						els.filter(
							(e) =>
								e.scrollHeight > e.clientHeight + 2 ||
								e.scrollWidth > e.clientWidth + 2,
						).length,
				),
			0,
		);
		await require("./test-summary-ui.cjs").sequence({ page, source, output });
		await page.locator("#hide-overlay").click();
		await source.waitForFunction(() => document.getElementById("board").hidden);
		await source.waitForFunction(() => document.getElementById("finale").hidden);
		assert.equal(await source.locator("#shade").isVisible(), false);
		await require("./test-streak-ui.cjs")({ app, page, source, output });
		await require("./test-finale-ui.cjs")({ app, page, source, output });
		await require("./test-live-summary-ui.cjs")({ app, page, source, output });
		await page.locator('[data-tab="overview"]').click();
		await app.evaluate(({ BrowserWindow }) =>
			BrowserWindow.getAllWindows()[0].setSize(1000, 720),
		);
		await page.waitForTimeout(200);
		await page.screenshot({ path: path.join(output, "overview-1000.png") });
		assert.equal(
			await page.evaluate(
				() => document.documentElement.scrollWidth > innerWidth,
			),
			false,
		);
		await require("./test-unsaved-ui.cjs")({ page, app, output });
		assert.deepEqual(errors, []);
		await app.close();
		app = await electron.launch({
			...(executablePath
				? { executablePath, args: ["--test-mode", "--start-tray"] }
				: { args: [root, "--test-mode", "--start-tray"] }),
			env: { ...process.env, STATS_DESK_TEST_DATA: profile },
			timeout: 45000,
		});
		const hidden = await app.firstWindow();
		await hidden.waitForLoadState("domcontentloaded");
		await hidden.waitForFunction(async () => (await desk.call('state')).value.settings.summaryWidth === 78);
		assert.equal(await hidden.evaluate(async () => (await desk.call('state')).value.settings.finale.html.includes('СВОЙ ЭКРАН')), true);
		assert.equal(
			await app.evaluate(({ BrowserWindow }) =>
				BrowserWindow.getAllWindows()[0].isVisible(),
			),
			false,
		);
		console.log(
			"Electron navigation, filters, manual role dates, unsaved dialog, source timing and 1920/1000 layouts passed",
		);
	} finally {
		await browser?.close();
		await app?.close();
	}
}
main().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
