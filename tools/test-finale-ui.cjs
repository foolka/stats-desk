const assert = require("node:assert/strict"), path = require("node:path");

// Imports can replace the sandboxed preview while the input debounce is pending.
async function readPreview(locator, read) {
	const deadline = Date.now() + 5000;
	while (true) {
		try { return await locator.evaluate(read, undefined, { timeout: 5000 }); }
		catch (error) {
			if (!/Frame was detached|Execution context was destroyed/.test(error.message) || Date.now() >= deadline) throw error;
		}
	}
}

// Exercise saved settings through the real IPC, while OBS reads the same isolated fixture.
module.exports = async function checkFinale({ page, source, app, output }) {
	await page.locator('[data-tab="finale"]').click();
	const save = () => page.locator('#finale-form [type="submit"]').first().click();
	await page.locator('#finale-preview-panel .finale__title').waitFor();
	assert.equal(await page.locator('[name$="Enabled"]').count(), 7);
	await page.locator('[name="titleText"]').fill("СПАСИБО, ЧАТ!\nВЫ ПРЕКРАСНЫ");
	await page.locator('[name="pinkEnabled"]').uncheck();
	await page.waitForFunction(() => !document.querySelector('#finale-preview-panel [data-finale-block="pink"]'));
	await page.locator('[data-tab="overview"]').click();
	await page.locator('#modal').waitFor();
	await page.locator('#modal [value="cancel"]').click();
	assert.equal(await page.locator('[name="titleText"]').inputValue(), "СПАСИБО, ЧАТ!\nВЫ ПРЕКРАСНЫ");
	await save();
	await page.locator('#finale-show').click();
	await source.waitForFunction(() => document.querySelector('#finale .finale__title')?.textContent === "СПАСИБО, ЧАТ!\nВЫ ПРЕКРАСНЫ");
	assert.equal(await source.locator('#finale [data-finale-block="pink"]').count(), 0);
	await page.locator('[name="footerText"]').fill("НЕСОХРАНЁННЫЙ ЧЕРНОВИК");
	await page.waitForTimeout(1200);
	assert.notEqual(await source.locator('#finale .finale__footer').textContent(), "НЕСОХРАНЁННЫЙ ЧЕРНОВИК");
	await page.locator('[name="footerText"]').fill("До следующего эфира!");
	await page.locator('[name="decoration"]').uncheck();
	await page.locator('#finale-show').click();
	await source.locator('#finale.finale--quiet').waitFor();
	assert.equal(await source.locator('#finale').evaluate(el => getComputedStyle(el, '::before').animationName), "none");
	await page.screenshot({ path: path.join(output, 'finale-editor-1500.png') });
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
	await page.locator('[name="titleText"]').scrollIntoViewIfNeeded();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
	await page.screenshot({ path: path.join(output, 'finale-editor-1000.png') });
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1000));
	await page.locator('[data-finale-mode="custom"]').click();
	const html = '<section class="thanks"><div class="thanks__title">СВОЙ ЭКРАН</div><div>До встречи, чат!</div></section>';
	const css = '.thanks { position:absolute; inset:180px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:40px; background:#153b30; border:8px solid #80ffce; font-size:60px; } .thanks__title { font-size:100px; color:#ffdf80; }';
	await page.locator('#finale-import-html').setInputFiles({ name: 'thanks.html', mimeType: 'text/html', buffer: Buffer.from(html) });
	await page.locator('#finale-import-css').setInputFiles({ name: 'thanks.css', mimeType: 'text/css', buffer: Buffer.from(css) });
	const frame = page.frameLocator('#finale-preview-panel iframe');
	await frame.locator('.thanks__title').waitFor();
	assert.equal(await page.locator('[name="html"]').inputValue(), html);
	assert.equal(await page.locator('[name="css"]').inputValue(), css);
	assert.equal(await page.locator('#finale-preview-panel iframe').getAttribute('sandbox'), '');
	assert.equal(await readPreview(frame.locator('.thanks__title'), el => getComputedStyle(el).color), 'rgb(255, 223, 128)');
	await page.locator('#finale-show').click();
	await source.frameLocator('#finale iframe').locator('.thanks__title').waitFor();
	await source.waitForTimeout(800);
	await source.screenshot({ path: path.join(output, 'finale-custom-1920.png'), omitBackground: true });
	assert.equal(await source.locator('#finale iframe').evaluate(el => el.contentDocument === null), true);
	await page.locator('[data-finale-mode="template"]').click();
	assert.equal(await page.locator('[name="titleText"]').inputValue(), "СПАСИБО, ЧАТ!\nВЫ ПРЕКРАСНЫ");
	assert.equal(await page.locator('[name="pinkEnabled"]').isChecked(), false);
	await page.locator('[data-finale-mode="custom"]').click();
	assert.equal(await page.locator('[name="html"]').inputValue(), html);
	// The template cannot execute handlers/scripts or reach the parent preload bridge.
	await page.locator('[name="html"]').fill(html + '<script>window.executed = true; parent.pwned = true;</script><img src="data:,invalid" onerror="window.executed=true">');
	await page.locator('[name="css"]').fill(css + '</style><script>window.executed=true</script>');
	await frame.locator('.thanks__title').waitFor();
	await page.waitForTimeout(400);
	assert.equal(await readPreview(frame.locator('body'), () => window.executed === true || typeof window.desk !== 'undefined'), false);
	assert.equal(await page.evaluate(() => window.pwned === true), false);
	await page.locator('[name="html"]').fill(html);
	await page.locator('[name="css"]').fill(css);
	await save();
	await page.locator('[data-tab="overview"]').click();
	await page.locator('[data-tab="finale"]').click();
	assert.equal(await page.locator('[name="html"]').inputValue(), html);
	await page.locator('[data-finale-mode="template"]').click();
	await page.locator('#finale-reset').click();
	await page.locator('#modal [value="cancel"]').click();
	assert.equal(await page.locator('[name="pinkEnabled"]').isChecked(), false);
	await page.locator('#finale-reset').click();
	await page.locator('#modal-ok').click();
	await page.waitForFunction(() => document.querySelector('[name="pinkEnabled"]').checked);
	assert.equal(await page.locator('[name="titleText"]').inputValue(), 'СПАСИБО\nЗА СТРИМ!');
	assert.equal(await page.locator('[name="html"]').inputValue(), html);
	// Long unbroken text must still fit inside the ending canvas.
	await page.locator('[name="titleText"]').fill('ДлинныйЗаголовок'.repeat(6));
	await page.locator('[name="subtitleText"]').fill('Очень длинное сообщение для проверки размеров текста. '.repeat(3));
	await page.locator('#finale-show').click();
	await source.waitForFunction(() => document.querySelector('#finale .finale__title')?.textContent.startsWith('Длинный'));
	await source.waitForTimeout(800);
	assert.equal(await source.locator('#finale').evaluate(el => {
		const panel = el.getBoundingClientRect();
		return [...el.querySelectorAll('[data-finale-block]')].every(child => {
			const r = child.getBoundingClientRect();
			return r.left >= panel.left && r.right <= panel.right && r.top >= panel.top && r.bottom <= panel.bottom && child.scrollWidth <= child.clientWidth + 1;
		});
	}), true);
	await source.screenshot({ path: path.join(output, 'finale-long-1920.png'), omitBackground: true });
	await page.locator('[name="enabled"]').uncheck();
	await save();
	await page.locator('#finale-hide').click();
	await page.locator('[data-tab="overlay"]').click();
	assert.equal(await page.locator('[name="summaryWidth"]').inputValue(), '82');
	await page.locator('[name="summaryWidth"]').fill('78');
	for (const checkbox of await page.locator('[name="block"]').all()) await checkbox.uncheck();
	await page.locator('[name="block"][value="summary"]').check();
	await page.locator('#show-overlay').click();
	await source.locator('#board').waitFor();
	const bounds = await source.locator('#board').boundingBox();
	assert.ok(bounds.x > 200 && bounds.x + bounds.width < 1720);
	await source.waitForFunction(() => document.getElementById('board').hidden, null, { timeout: 9000 });
	assert.equal(await source.locator('#finale').isVisible(), false);
	assert.equal(await source.locator('#shade').isVisible(), false);
	await page.locator('#hide-overlay').click();
	await page.locator('[data-tab="finale"]').click();
	await page.locator('[name="enabled"]').check();
	await save();
	assert.equal(await page.evaluate(async () => (await desk.call('state')).value.settings.summaryWidth), 78);
};
