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
	const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-ui-")));
	let app, browser;
	try {
		const executablePath = process.env.STATS_TEST_EXE;
		app = await electron.launch({
			...(executablePath ? { executablePath, args: ["--test-mode"] } : { args: [root, "--test-mode"] }),
			env: { ...process.env, STATS_DESK_TEST_DATA: profile },
			timeout: 45000,
		});
		const page = await app.firstWindow(),
			errors = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.locator(".b-metric__value").first().waitFor({ timeout: 20000 });
		assert.equal(await page.locator(".b-metric").count(), 4);
		assert.ok(Number((await page.locator(".b-metric__value").first().innerText()).replace(/\D/g, "")) > 100);
		await page.screenshot({ path: path.join(output, "overview.png") });
		for (const tab of [
			"users",
			"words",
			"raids",
			"followers",
			"gifts",
			"roles",
			"overlay",
			"connect",
			"settings",
			"history",
		]) {
			await page.locator(`[data-tab="${tab}"]`).click();
			await page.waitForTimeout(100);
			assert.ok((await page.locator("#content").innerText()).length > 10);
			assert.equal(
				await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
				false,
				tab + " page overflow",
			);
		}
		await page.locator('[data-tab="roles"]').click();
		await page.locator("[data-role-days]").first().click();
		await page.locator("#role-days").fill("123");
		await page.locator("#modal-ok").click();
		await page.getByText("123 дн.", { exact: true }).waitFor();
		await page.screenshot({ path: path.join(output, "roles.png") });
		await page.locator('[data-tab="settings"]').click();
		await page.locator('[name="excluded"]').fill("nightbot, custom_bot");
		await page.locator('[data-tab="overview"]').click();
		await page.locator("#modal").waitFor();
		await page.getByRole("button", { name: "Отмена", exact: true }).click();
		assert.equal(await page.locator('[name="excluded"]').inputValue(), "nightbot, custom_bot");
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
		await page.locator('[data-tab="overlay"]').click();
		await page.locator('[name="opacity"]').fill("85");
		await page.locator("#show-overlay").click();
		const url = await page.locator("#source-url").inputValue();
		browser = await chromium.launch({ channel: "chrome", headless: true });
		const source = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		source.on("pageerror", (e) => errors.push(e.message));
		await source.goto(url);
		await source.locator(".stat-card").first().waitFor();
		await source.waitForTimeout(800);
		assert.equal(await source.locator(".stat-card").count(), 3);
		assert.equal(await source.locator(".stat-card:visible").count(), 1);
		await source.waitForTimeout(6200);
		assert.equal(await source.locator(".stat-card:visible").count(), 3);
		await source.screenshot({ path: path.join(output, "overlay-1920.png"), omitBackground: true });
		assert.equal(
			await source
				.locator(".stat-card")
				.evaluateAll(
					(els) =>
						els.filter((e) => e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2)
							.length,
				),
			0,
		);
		await source.waitForFunction(() => document.getElementById("board").hidden, { timeout: 12000 });
		await source.waitForFunction(() => !document.getElementById("board").hidden, { timeout: 10000 });
		await source.reload();
		await source.locator("#board").waitFor({ timeout: 20000 });
		await page.locator("#hide-overlay").click();
		await source.waitForFunction(() => document.getElementById("board").hidden);
		await page.locator('[data-tab="overview"]').click();
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
		await page.waitForTimeout(200);
		await page.screenshot({ path: path.join(output, "overview-1000.png") });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
		assert.deepEqual(errors, []);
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
