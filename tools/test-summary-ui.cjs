const assert = require("node:assert/strict"), path = require("node:path");

// Move a disabled block without changing its checkbox; persist and revisit the editor.
async function order({ page, app, output }) {
	assert.equal(await page.locator('[name="block"][value="raidsOut"]').count(), 0);
	assert.equal(await page.locator("[data-block-key]").count(), 8);
	const gifts = page.locator('[data-block-key="gifts"]');
	await gifts.locator('[name="block"]').uncheck();
	for (let i = 0; i < 7; i++) await gifts.locator('[data-block-move="-1"]').click();
	assert.equal(await gifts.locator('[name="block"]').isChecked(), false);
	assert.equal(await gifts.locator('[data-block-move="-1"]').isDisabled(), true);
	assert.deepEqual(await page.locator(".b-block-order__number").allTextContents(), ["1", "2", "3", "4", "5", "6", "7", "8"]);
	await gifts.locator('[data-block-move="1"]').click();
	assert.equal(await page.locator("[data-block-key]").nth(1).getAttribute("data-block-key"), "gifts");
	await gifts.locator('[data-block-move="-1"]').click();
	await gifts.locator('[name="block"]').check();
	await page.locator('#overlay-form [type="submit"]').click();
	await page.locator('[data-tab="overview"]').click();
	await page.locator('[data-tab="overlay"]').click();
	assert.equal(await page.locator("[data-block-key]").first().getAttribute("data-block-key"), "gifts");
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
	await page.screenshot({ path: path.join(output, "summary-order-1000.png") });
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1000));
}

// Observe the real clock through page changes and the persistent finale, then restart and recover.
async function sequence({ page, source, output }) {
	assert.equal(await source.locator(".stat-card__title").first().textContent(), "Подаренные подписки");
	assert.notEqual(await source.locator("#board").evaluate((el) => getComputedStyle(el, "::before").animationName), "none");
	await source.evaluate(() => {
		window.emptySummaryFrames = 0;
		window.summaryMonitor = setInterval(() => {
			if (document.getElementById("board").hidden && document.getElementById("finale").hidden) window.emptySummaryFrames++;
		}, 25);
	});
	await source.waitForFunction(() => document.getElementById("page").textContent === "2 / 3", null, { timeout: 10000 });
	await source.waitForTimeout(800);
	assert.equal(await source.locator(".stat-card:visible").count(), 1);
	await source.waitForFunction(() => document.getElementById("page").textContent === "3 / 3", null, { timeout: 15000 });
	assert.equal(await source.locator(".stat-card").count(), 2);
	await source.locator("#finale").waitFor({ timeout: 12000 });
	await source.waitForTimeout(900);
	assert.equal(await source.evaluate(() => { clearInterval(window.summaryMonitor); return window.emptySummaryFrames; }), 0);
	assert.equal(await source.locator("#shade").isVisible(), true);
	assert.equal(await source.locator("#board").isVisible(), false);
	assert.equal(await source.locator(".stat-card").count(), 0);
	assert.equal(await source.locator("#finale").evaluate((el) => getComputedStyle(el).opacity), "1");
	await source.screenshot({ path: path.join(output, "finale-1920.png"), omitBackground: true });
	// Decorative edge strokes intentionally extend outside the panel; content must not.
	assert.equal(await source.locator("#finale").evaluate((el) => {
		const panel = el.getBoundingClientRect();
		return [...el.querySelectorAll("[class^='finale__']")].every((child) => {
			const rect = child.getBoundingClientRect();
			return rect.left >= panel.left && rect.right <= panel.right && rect.top >= panel.top && rect.bottom <= panel.bottom
				&& child.scrollWidth <= child.clientWidth;
		}) && panel.left >= 20 && panel.right <= innerWidth - 20 && panel.top >= 20 && panel.bottom <= innerHeight - 20;
	}), true);
	await source.reload();
	await source.locator("#finale").waitFor();
	await source.emulateMedia({ reducedMotion: "reduce" });
	assert.equal(await source.locator("#finale").evaluate((el) => getComputedStyle(el, "::before").animationName), "none");
	assert.equal(await source.locator(".finale__sticker").first().evaluate((el) => getComputedStyle(el).animationName), "none");
	await source.emulateMedia({ reducedMotion: "no-preference" });
	await page.locator("#show-overlay").click();
	await source.locator("#board").waitFor();
	assert.equal(await source.locator("#page").textContent(), "1 / 3");
	assert.equal(await source.locator("#finale").isVisible(), false);
}

module.exports = { order, sequence };
