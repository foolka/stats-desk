const assert = require("node:assert/strict");
const path = require("node:path");

// Exercise the actual renderer and keep extra rows confined to the demo window.
module.exports = async function testSorting({ page, app, output }) {
	const header = (table, key) => page.locator(`#sort-${table}-${key}`);
	const direction = (table, key) => header(table, key).evaluate(el => el.closest("th").ariaSort);
	const names = () => page.locator(".b-columns .b-table").first().locator(".b-person__name").allTextContents();
	const amounts = () => page.locator("#raid-history .b-table__td:last-child").allTextContents();
	const original = await names();
	assert.equal(await direction("raidsIn", "viewers"), "descending");
	await header("raidsIn", "viewers").click();
	assert.deepEqual(await names(), [...original].reverse());
	await header("raidsOut", "times").click();
	assert.equal(await direction("raidsOut", "times"), "descending");
	assert.equal(await direction("raidsIn", "viewers"), "ascending");
	assert.equal(await direction("raidsInHistory", "at"), "descending");
	await header("raidsIn", "name").click();
	const alpha = [...original].sort((a, b) => a.localeCompare(b, "ru"));
	assert.deepEqual(await names(), alpha);
	await header("raidsIn", "name").press("Enter");
	assert.deepEqual(await names(), alpha.reverse());
	await header("raidsInHistory", "amount").click();
	const values = (await amounts()).map(Number);
	assert.deepEqual(values, [...values].sort((a, b) => b - a));
	await header("raidsInHistory", "at").click();
	await header("raidsInHistory", "at").click();
	const dates = await page.locator("#raid-history time").evaluateAll(els => els.map(el => Date.parse(el.dateTime)));
	assert.deepEqual(dates, [...dates].sort((a, b) => a - b));
	await page.evaluate(() => refresh(true));
	assert.equal(await direction("raidsIn", "name"), "descending");
	assert.equal(await direction("raidsInHistory", "at"), "ascending");
	assert.equal(await direction("raidsOut", "times"), "descending");

	// Verify that a count of 10 sorts after 2, and the original report is not reordered.
	await page.evaluate(() => {
		state.report.raidsIn = [10, 100, 2].map(times => ({ name: "Channel" + times, times, viewers: times * 10 }));
		render();
	});
	await header("raidsIn", "times").click();
	assert.deepEqual(await names(), ["Channel100", "Channel10", "Channel2"]);
	await header("raidsIn", "times").click();
	assert.deepEqual(await names(), ["Channel2", "Channel10", "Channel100"]);
	assert.deepEqual(await page.evaluate(() => state.report.raidsIn.map(row => row.times)), [10, 100, 2]);
	await page.evaluate(() => refresh(true));
	for (const width of [1101, 1100, 960, 1500]) {
		await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 860), width);
		await page.waitForFunction(w => innerWidth === w, width);
		assert.ok(await page.locator(".b-table-wrap").evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth + 1)));
		if (width === 1101) await page.screenshot({ path: path.join(output, "raids-sorted.png") });
	}
	await page.locator('[data-tab="users"]').click();
	await page.locator("#search").fill("Neon");
	await header("users", "presence").click();
	assert.equal(await page.locator("#sort").inputValue(), "presence");
	assert.equal(await page.locator("#search").inputValue(), "Neon");
	assert.equal(await page.locator(".b-table__body .b-table__tr").count(), 1);
	await page.locator("#search").fill("");
	await page.locator("#sort").selectOption("login");
	assert.equal(await direction("users", "login"), "ascending");
	// Sort across the full filtered list rather than just the page in view.
	await page.evaluate(() => {
		state.report.users = Array.from({ length: 102 }, (_, index) => ({
			login: "viewer" + index, messages: index, roles: [], presence: 0, gifts: 0,
		}));
		render();
	});
	await page.locator("#next-page").click();
	assert.equal(await page.locator(".b-person__login").first().innerText(), "viewer100");
	await header("users", "messages").click();
	assert.equal(await page.locator(".b-person__login").first().innerText(), "viewer101");
	assert.equal(await page.locator(".b-person__login").count(), 100);
	await page.evaluate(() => refresh(true));
	await page.locator('[data-tab="raids"]').click();
	assert.equal(await direction("raidsIn", "times"), "ascending");
};
