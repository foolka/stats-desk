const {
	app,
	BrowserWindow,
	ipcMain,
	dialog,
	shell,
	safeStorage,
	Tray,
	Menu,
	clipboard,
} = require("electron");
const path = require("node:path"),
	fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { Store, atomic, selectProfile } = require("./core/store.cjs");
const { Engine } = require("./core/engine.cjs");
const { Overlay } = require("./core/overlay.cjs");
const { TwitchAuth } = require("./core/twitch-auth.cjs");
const { Twitch } = require("./core/twitch.cjs");
const { ObsRecovery } = require("./core/obs-control.cjs");
const test = process.argv.includes("--test-mode"),
	demo = process.argv.includes("--demo"),
	isolated = test || demo;
let startupError,
	win,
	tray,
	store,
	engine,
	overlay,
	auth,
	twitch,
	recovery,
	quitting = false,
	readyToQuit = false,
	changeTimer;
const production = path.join(app.getPath("appData"), "StatsDesk");
try {
	app.setPath(
		"userData",
		selectProfile(
			production,
			isolated,
			test ? process.env.STATS_DESK_TEST_DATA : path.join(app.getPath("appData"), "StatsDeskDemo"),
		),
	);
} catch (e) {
	startupError = e;
}
app.setAppUserModelId("com.fermionaplay.statsdesk");
const primary = startupError ? true : app.requestSingleInstanceLock();
if (!primary) app.quit();
const profile = app.getPath("userData"),
	editorUrl = pathToFileURL(path.join(__dirname, "ui/index.html")).href;
// Credentials are Windows-encrypted and never exposed to UI snapshots or exports.
function privateLoad(name) {
	const file = path.join(profile, name);
	if (!fs.existsSync(file)) return null;
	if (!safeStorage.isEncryptionAvailable()) throw Error("Защищённое хранилище недоступно.");
	return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
}
function privateSave(name, value) {
	if (!safeStorage.isEncryptionAvailable()) throw Error("Защищённое хранилище недоступно.");
	atomic(path.join(profile, name), safeStorage.encryptString(JSON.stringify(value)));
}
function show() {
	if (win && !win.isDestroyed()) {
		win.show();
		if (win.isMinimized()) win.restore();
		win.focus();
	}
}
function changed() {
	if (changeTimer || quitting) return;
	changeTimer = setTimeout(() => {
		changeTimer = null;
		if (win && !win.isDestroyed()) win.webContents.send("desk:changed");
	}, 500);
}
function state(query = {}) {
	const summary = query.overlayOnly === true;
	const editor = summary || query.boardEditor === "commands" || query.boardEditor === "streaks";
	return {
		version: require("./package.json").version,
		demo: isolated,
		settings: store.settings(),
		commandIssues: summary || query.boardEditor === "streaks" ? [] : engine.commandIssues({ sessionId: engine.current?.sessionId || engine.sessions()[0]?.id }),
		commandVersion: engine.observing && engine.current ? engine.current.sessionId + ":" + engine.commandRevision : "",
		report: editor ? engine.reportHeader() : engine.report(query),
		streaks: summary || query.boardEditor === "commands" ? [] : engine.streaks(),
		auth: auth.view(),
		twitch: { status: twitch.status, subscriptions: twitch.subscriptions },
		source: overlay.view(),
		recovery: recovery.view(),
		history: editor ? [] : store.history(),
		profile,
		channel: store.meta("channel"),
		now: Date.now(),
	};
}
// Exports contain aggregate counts, never OAuth, OBS passwords or overlay keys.
async function exportStats(query) {
	const report = engine.report(query),
		target = await dialog.showSaveDialog(win, {
			defaultPath: "stats-" + new Date().toISOString().slice(0, 10) + ".json",
			filters: [
				{ name: "JSON", extensions: ["json"] },
				{ name: "CSV: участники", extensions: ["csv"] },
			],
		});
	if (target.canceled) return;
	if (path.extname(target.filePath).toLowerCase() === ".csv") {
		const escape = (v) =>
			'"' + String(/^[=+\-@\t\r]/.test(String(v)) ? "'" + v : v).replaceAll('"', '""') + '"';
		const lines = [
			["Ник", "Сообщений", "Секунд в чате", "Подарков"],
			...report.users.map((u) => [u.login, u.messages, u.presence, u.gifts]),
		];
		atomic(target.filePath, "\uFEFF" + lines.map((r) => r.map(escape).join(";")).join("\r\n"));
	} else
		atomic(target.filePath, JSON.stringify({ version: 1, exportedAt: Date.now(), query, report }, null, 2));
	return target.filePath;
}
async function start() {
	if (startupError) throw startupError;
	store = new Store(profile);
	if (store.meta("lastBackupDay") !== new Date().toISOString().slice(0, 10)) {
		store.backup();
		store.setMeta("lastBackupDay", new Date().toISOString().slice(0, 10));
	}
	engine = new Engine(store, { changed, chat: (event) => overlay?.command(event) });
	if (isolated) require("./core/demo.cjs").seedDemo(engine, true);
	overlay = new Overlay({ store, engine, port: isolated ? 0 : undefined });
	await overlay.start();
	auth = new TwitchAuth({
		saved: isolated ? null : privateLoad("auth.bin"),
		pending: isolated ? null : privateLoad("pending-auth.bin"),
		save: (v) => privateSave("auth.bin", v),
		savePending: (v) => privateSave("pending-auth.bin", v),
		acceptIdentity: (saved) => !store.meta("channel") || store.meta("channel").id === saved.user.id,
	});
	twitch = new Twitch({ auth, engine, changed, test: isolated });
	auth.on("change", changed);
	recovery = new ObsRecovery({
		overlay,
		engine: { playing: () => false },
		store,
		config: isolated ? null : privateLoad("obs-control.bin"),
		changed,
	});
	win = new BrowserWindow({
		width: 1500,
		height: 1000,
		minWidth: 960,
		minHeight: 680,
		title: "Stats Desk",
		show: false,
		frame: false,
		backgroundColor: "#181c1e",
		icon: path.join(__dirname, "assets/icon.ico"),
		autoHideMenuBar: true,
		webPreferences: {
			preload: path.join(__dirname, "preload.cjs"),
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
		},
	});
	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	win.webContents.on("will-navigate", (e, target) => {
		if (target !== editorUrl) e.preventDefault();
	});
	win.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
	win.webContents.session.setPermissionCheckHandler(() => false);
	require("./core/taskbar.cjs").attachTaskbar({
		app,
		shell,
		ipcMain,
		win,
		test: isolated,
		name: "Stats Desk",
		appId: "com.fermionaplay.statsdesk",
	});
	const actions = {
		state,
		settings: (v) => {
			if (v.clientId !== undefined && v.clientId !== store.settings().clientId && auth.saved)
				throw Error("Сначала выйдите из Twitch.");
			const old = store.settings(),
				next = store.saveSettings(v);
			if (old.excluded !== next.excluded) engine.resetPresence();
			if (old.collect !== next.collect) {
				twitch.stop();
				if (next.collect) void twitch.tick();
			}
			return next;
		},
		login: () => {
			if (isolated) throw Error("В демо вход отключён.");
			return auth.start(store.settings().clientId);
		},
		openLogin: () => {
			const url = auth.view().pending?.url;
			if (url) return shell.openExternal(url);
		},
		cancelLogin: () => auth.cancel(),
		logout: () => {
			twitch.stop();
			auth.logout();
		},
		refreshRoles: () => twitch.refreshRoles(),
		changeRole: (v) => twitch.changeRole(v),
		roleDate: (v) => engine.manualRoleDate(v),
		ignoreWord: (word) => engine.ignoreWord(word),
		showOverlay: (q) => overlay.show(q),
		previewSummary: (q) => overlay.previewSummary(q),
		toggleLiveSummary: () => overlay.toggleLiveSummary(),
		showFinale: () => overlay.showFinale(),
		hideOverlay: () => overlay.hide(),
		showStreaks: () => overlay.showStreaks(),
		hideStreaks: () => overlay.hideStreaks(),
		commandRows: (trigger) => {
			const rule = store.settings().commands.find(c => c.trigger === trigger);
			return rule ? engine.commandRows(rule) : [];
		},
		showCommand: (trigger) => overlay.showCommand(trigger),
		hideCommand: () => overlay.hideCommand(),
		copyUrl: () => clipboard.writeText(overlay.url()),
		preview: () => shell.openExternal(overlay.url().replace("/overlay#", "/overlay?preview=1#")),
		obsAuto: (enabled) => {
			if (enabled && !recovery.config) throw Error("Сначала подключите OBS.");
			store.setMeta("obsAutoRecover", enabled === true);
		},
		obsConnect: async (config) => {
			if (isolated) throw Error("В демо OBS не изменяется.");
			await recovery.configure(config);
			privateSave("obs-control.bin", config);
			store.setMeta("obsAutoRecover", true);
		},
		obsDetect: async () => {
			if (isolated) throw Error("В демо OBS не изменяется.");
			const file = path.join(app.getPath("appData"), "obs-studio/plugin_config/obs-websocket/config.json");
			if (!fs.existsSync(file))
				throw Error(
					"Настройки OBS WebSocket не найдены. Включите сервер в OBS → Сервис → Настройки сервера WebSocket.",
				);
			const config = JSON.parse(fs.readFileSync(file, "utf8"));
			if (!config.server_enabled) throw Error("Включите сервер WebSocket в настройках OBS.");
			const value = {
				port: config.server_port || 4455,
				password: config.auth_required ? config.server_password || "" : "",
			};
			await recovery.configure(value);
			privateSave("obs-control.bin", value);
			store.setMeta("obsAutoRecover", true);
		},
		backup: () => store.backup(),
		openProfile: () => shell.openPath(profile),
		exportStats,
		demo: () => {
			const args = app.isPackaged ? ["--demo"] : [app.getAppPath(), "--demo"];
			require("node:child_process")
				.spawn(process.execPath, args, { detached: true, stdio: "ignore", windowsHide: true })
				.unref();
		},
		windowState: () => ({ maximized: win.isMaximized() }),
		windowMinimize: () => win.minimize(),
		windowMaximize: () => {
			if (win.isMaximized()) win.unmaximize();
			else win.maximize();
		},
		windowClose: () => win.close(),
		windowTray: () => win.hide(),
	};
	for (const [name, fn] of Object.entries(actions))
		ipcMain.handle("desk:" + name, async (event, input) => {
			if (
				quitting ||
				event.sender !== win.webContents ||
				event.senderFrame !== win.webContents.mainFrame ||
				event.senderFrame.url !== editorUrl
			)
				throw Error("Untrusted frame");
			try {
				const value = await fn(input);
				// A preview is a read. Notifying its own listener would start a refresh loop.
				if (!["state", "previewSummary", "commandRows", "windowState"].includes(name)) changed();
				return { ok: true, value };
			} catch (e) {
				return { ok: false, error: e.message };
			}
		});
	win.on("close", (e) => {
		if (!readyToQuit) {
			e.preventDefault();
			if (!quitting && store.settings().closeToTray) win.hide();
			else app.quit();
		}
	});
	tray = new Tray(path.join(__dirname, "assets/icon.ico"));
	tray.setToolTip("Stats Desk");
	tray.on("double-click", show);
	tray.setContextMenu(
		Menu.buildFromTemplate([
			{ label: "Stats Desk", click: show },
			{ label: "Выход", click: () => app.quit() },
		]),
	);
	await win.loadURL(editorUrl);
	if (!process.argv.includes("--start-tray")) show();
	if (!isolated) {
		recovery.start();
		auth.resume();
		void twitch.tick();
	}
}
app.on("second-instance", show);
app.on("before-quit", (event) => {
	if (readyToQuit) return;
	event.preventDefault();
	if (quitting) return;
	quitting = true;
	void (async () => {
		clearTimeout(changeTimer);
		twitch?.close();
		auth?.dispose();
		recovery?.close();
		await overlay?.close();
		store?.close();
		tray?.destroy();
		readyToQuit = true;
		app.quit();
	})();
});
if (primary)
	app
		.whenReady()
		.then(start)
		.catch(async (e) => {
			await dialog.showMessageBox({
				type: "error",
				title: "Stats Desk",
				message: "Приложение не запущено. Существующие данные не заменены.",
				detail: e.message,
			});
			app.quit();
		});
