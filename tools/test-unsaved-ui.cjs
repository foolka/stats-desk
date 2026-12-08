const { _electron: electron } = require("playwright");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");

// Use the real settings IPC and a disposable profile; never connect to live Twitch.
async function check({ page, app, output }) {
	const go = async tab => {
		await page.locator(`[data-tab="${tab}"]`).click();
		assert.equal(await page.locator("#modal").isVisible(), false, `Unexpected unsaved warning navigating to ${tab}`);
	};
	const saveVip = async value => {
		await page.locator("#vip-capacity").fill(value);
		await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
		await page.waitForFunction(async value => (await desk.call("state")).value.settings.vipCapacity === (value === "" ? null : Number(value)), value);
		await page.waitForFunction(() => document.getElementById("toast").textContent === "Лимит VIP сохранён");
	};
	await go("roles");
	await saveVip("80");
	await page.locator("#vip-capacity").fill("79");
	await page.locator("#vip-capacity").fill("80");
	await go("overview");
	await go("roles");
	await page.locator("#vip-capacity").fill("90");
	await page.locator("#roles-kind").selectOption("vip");
	await page.locator("#roles-search").fill("pixel");
	assert.equal(await page.locator("#vip-capacity").inputValue(), "90", "Role filters must preserve the draft");
	await page.locator("#roles-reset").click();
	await page.locator('[data-role-sort="days"]').click();
	const dateButton = page.locator("[data-role-days]").first();
	const dateUser = await dateButton.getAttribute("data-role-days");
	const dateRole = await dateButton.getAttribute("data-role");
	const dateRow = page.getByRole("row").filter({ has: page.locator(`[data-role-days="${dateUser}"][data-role="${dateRole}"]`) });
	await dateButton.click();
	await page.locator("#role-days").fill("123");
	await page.locator("#modal-ok").click();
	await dateRow.getByText("123 дн.", { exact: true }).waitFor();
	assert.equal(await page.locator("#vip-capacity").inputValue(), "90", "Saving a role date must not discard capacity");
	await page.locator('[data-tab="overview"]').click();
	await page.locator("#modal").waitFor();
	assert.match(await page.locator("#modal-body").innerText(), /Всего мест VIP.*80 → 90/);
	assert.doesNotMatch(await page.locator("#modal-body").innerText(), /123|Срок|Фильтр/);
	await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
	await page.screenshot({ path: path.join(output, "unsaved-vip-1000.png") });
	await page.getByRole("button", { name: "Отмена", exact: true }).click();
	await page.waitForFunction(() => document.activeElement.id === "vip-capacity");
	await saveVip("90");
	await go("overview");
	await go("roles");

	// A successful role operation is immediate, not a pending settings edit.
	await app.evaluate(({ app }) => {
		if (!process.argv.includes("--test-mode") || app.getPath("userData") !== process.env.STATS_DESK_TEST_DATA) throw Error("Isolated profile required");
		const require = process.mainModule.require.bind(process.mainModule);
		const { Engine } = require(require("node:path").join(app.getAppPath(), "core/engine.cjs"));
		const report = Engine.prototype.report;
		Engine.prototype.report = function (...args) { globalThis.unsavedTestEngine = this; Engine.prototype.report = report; return report.apply(this, args); };
		const { Twitch } = require(require("node:path").join(app.getAppPath(), "core/twitch.cjs"));
		Twitch.prototype.changeRole = async function ({ login, role, active, confirmed }) {
			if (!this.test || !confirmed) throw Error("Test confirmation required");
			const user = this.engine.report().roles.find(row => row.login === login);
			this.engine.role(user.user_id, role, active, Date.now(), "app");
		};
	});
	await page.evaluate(() => desk.call("state"));
	const login = await page.locator('[data-role-remove][data-role="vip"]').first().getAttribute("data-role-remove");
	await page.locator(`[data-role-remove="${login}"][data-role="vip"]`).click();
	await page.locator("#modal-ok").click();
	await page.locator(`[data-role-remove="${login}"][data-role="vip"]`).waitFor({ state: "detached" });
	await go("overview");
	await go("roles");
	assert.equal(await page.locator(`[data-role-remove="${login}"][data-role="vip"]`).count(), 0);
	await saveVip("0");
	await go("overview");
	await go("roles");
	assert.equal(await page.locator("#vip-capacity").inputValue(), "0");
	await saveVip("");
	await go("overview");
	await go("roles");
	assert.equal(await page.locator("#vip-capacity").inputValue(), "");

	// Errors and late responses cannot mark another value as saved.
	await page.evaluate(() => {
		window.originalTestCall = call;
		call = async (name, value) => {
			if (name === "settings" && value.vipCapacity !== undefined) {
				if (window.failSave) throw Error("TEST_SAVE_FAILED");
				if (window.delaySave) { window.saveWaiting = true; await new Promise(resolve => { window.finishSave = resolve; }); }
			}
			return window.originalTestCall(name, value);
		};
		window.failSave = true;
	});
	await page.locator("#vip-capacity").fill("60");
	await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
	await page.waitForFunction(() => document.getElementById("toast").textContent === "TEST_SAVE_FAILED");
	await page.locator('[data-tab="overview"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /не указано → 60/);
	await page.getByRole("button", { name: "Отмена", exact: true }).click();
	await page.evaluate(() => { window.failSave = false; window.delaySave = true; });
	await page.getByRole("button", { name: "Сохранить лимит VIP", exact: true }).click();
	await page.waitForFunction(() => window.saveWaiting);
	await page.locator("#vip-capacity").fill("70");
	await page.evaluate(() => { window.delaySave = false; window.finishSave(); });
	await page.waitForFunction(async () => (await desk.call("state")).value.settings.vipCapacity === 60);
	await page.waitForFunction(() => document.getElementById("toast").textContent === "Лимит VIP сохранён");
	await page.locator('[data-tab="overview"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /60 → 70/);
	await page.locator("#modal-ok").click();
	await go("roles");
	assert.equal(await page.locator("#vip-capacity").inputValue(), "60");
	await page.evaluate(() => { call = window.originalTestCall; });

	await go("settings");
	const original = await page.locator('[name="excluded"]').inputValue();
	await page.locator('[name="excluded"]').fill("<img src=x onerror=alert(1)>");
	await page.locator('[data-window="windowClose"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /Настройки: Исключённые ники/);
	assert.equal(await page.locator("#modal-body img").count(), 0);
	await page.getByRole("button", { name: "Отмена", exact: true }).click();
	await page.locator('[name="excluded"]').fill(original);
	await go("overlay");
	await page.locator('[name="opacity"]').fill("42");
	await page.locator('[data-block-move="1"]').first().click();
	await page.locator("#refresh").click();
	assert.equal(await page.locator('[name="opacity"]').inputValue(), "42");
	await page.locator('[data-tab="roles"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /Плотность фона/);
	assert.match(await page.locator("#modal-body").innerText(), /Порядок блоков/);
	await page.locator("#modal-ok").click();
	await go("streaks");
	await page.locator('[name="title"]').fill("Несохранённые стрики");
	await page.locator('[data-tab="roles"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /Стрики: Заголовок/);
	await page.locator("#modal-ok").click();
	await go("finale");
	await page.locator('[name="titleText"]').fill("Несохранённый финал");
	await page.locator('[data-tab="roles"]').click();
	assert.match(await page.locator("#modal-body").innerText(), /Экран «Спасибо»/);
	await page.locator("#modal-ok").click();
	console.log("Unsaved editors: VIP save/revert, filters, role removal/date, zero/unset, failed/delayed saves, close warning and exact field labels passed.");
}

// The optional executable path checks the packaged application with the same fixture.
async function main() {
	const root = path.resolve(__dirname, ".."), output = path.join(root, "artifacts");
	fs.mkdirSync(output, { recursive: true });
	const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-unsaved-")));
	const executablePath = process.env.STATS_TEST_EXE;
	let app;
	try {
		app = await electron.launch({ ...(executablePath ? { executablePath, args: ["--test-mode"] } : { args: [root, "--test-mode"] }), env: { ...process.env, STATS_DESK_TEST_DATA: profile }, timeout: 45000 });
		const page = await app.firstWindow(), errors = [];
		page.on("pageerror", error => errors.push(error.message));
		await page.locator(".b-metric").first().waitFor();
		await check({ page, app, output });
		assert.deepEqual(errors, []);
	} finally { await app?.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = check;
