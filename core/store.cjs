const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const model = require("./model.cjs");
// Atomic sidecars never replace the database.
function atomic(file, data) {
	const temp = file + "." + randomUUID() + ".tmp";
	fs.writeFileSync(temp, data, { flag: "wx", flush: true });
	fs.renameSync(temp, file);
}
// Tests must not resolve into the production profile, including through junctions.
function selectProfile(production, test, override) {
	if (!test) return production;
	if (!override) throw Error("Тесту нужна отдельная папка данных.");
	const real = (p) => (fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p));
	const relative = path.relative(real(production), real(override));
	if (!relative || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)))
		throw Error("Нельзя тестировать в рабочем профиле.");
	return path.resolve(override);
}
class Store {
	constructor(root) {
		this.root = root;
		fs.mkdirSync(root, { recursive: true });
		const file = path.join(root, "stats.sqlite"),
			marker = path.join(root, "profile-identity.json");
		for (const p of [root, file, marker])
			if (fs.existsSync(p) && fs.realpathSync.native(p).toLowerCase() !== path.resolve(p).toLowerCase())
				throw Error("Папка данных перенаправлена. База не изменена.");
		const exists = fs.existsSync(file);
		if (
			exists &&
			fs
				.readdirSync(root)
				.some(
					(n) =>
						n !== "stats.sqlite" && /\.(?:sqlite|db)$/i.test(n) && fs.statSync(path.join(root, n)).size > 0,
				)
		)
			throw Error("В папке несколько баз. Автоматический выбор отключён; данные не изменены.");
		if (
			!exists &&
			fs
				.readdirSync(root)
				.some((n) => /\.sqlite(?:-wal|-shm)?$|\.db$|^profile-identity|^auth\.bin$|^backups$/i.test(n))
		)
			throw Error("Есть существующие данные, но stats.sqlite не найден. Новый профиль не создан.");
		this.db = new DatabaseSync(file);
		try {
			if (
				exists &&
				(this.db.prepare("PRAGMA user_version").get().user_version !== 1 ||
					this.db.prepare("PRAGMA quick_check").get().quick_check !== "ok")
			)
				throw Error("База повреждена или принадлежит другой версии.");
			if (exists && fs.existsSync(marker) && JSON.parse(fs.readFileSync(marker)).id !== this.meta("identity"))
				throw Error("Идентификатор базы не совпадает. Данные не заменены.");
			this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
				CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,started INTEGER NOT NULL,ended INTEGER,title TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS segments(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,started INTEGER NOT NULL,ended INTEGER,last_seen INTEGER NOT NULL,confirmed_end INTEGER NOT NULL DEFAULT 0);
				CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,login TEXT NOT NULL,name TEXT NOT NULL,avatar TEXT NOT NULL DEFAULT '',avatar_at INTEGER NOT NULL DEFAULT 0,last_seen INTEGER NOT NULL);
				CREATE TABLE IF NOT EXISTS counts(session_id TEXT NOT NULL,user_id TEXT NOT NULL,messages INTEGER NOT NULL DEFAULT 0,presence INTEGER NOT NULL DEFAULT 0,gifts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(session_id,user_id));
				CREATE TABLE IF NOT EXISTS command_counts(
					trigger TEXT NOT NULL, session_id TEXT NOT NULL, user_id TEXT NOT NULL,
					uses INTEGER NOT NULL, PRIMARY KEY(trigger,session_id,user_id));
				CREATE TABLE IF NOT EXISTS command_attempts(
					id TEXT PRIMARY KEY, trigger TEXT NOT NULL, metric TEXT NOT NULL, session_id TEXT NOT NULL, user_id TEXT NOT NULL,
					at INTEGER NOT NULL, score REAL, percent INTEGER, reason TEXT NOT NULL DEFAULT 'timeout',
					UNIQUE(trigger,metric,session_id,user_id));
				CREATE INDEX IF NOT EXISTS command_pending_time ON command_attempts(session_id,at) WHERE score IS NULL;
				CREATE TABLE IF NOT EXISTS terms(session_id TEXT NOT NULL,kind TEXT NOT NULL,term TEXT NOT NULL,label TEXT NOT NULL,image TEXT NOT NULL DEFAULT '',count INTEGER NOT NULL,PRIMARY KEY(session_id,kind,term));
				CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,type TEXT NOT NULL,session_id TEXT NOT NULL,user_id TEXT NOT NULL,amount INTEGER NOT NULL,at INTEGER NOT NULL,detail TEXT NOT NULL);
				CREATE INDEX IF NOT EXISTS events_session ON events(session_id,type,at);
				CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,at INTEGER NOT NULL);
				CREATE TABLE IF NOT EXISTS roles(user_id TEXT NOT NULL,role TEXT NOT NULL,active INTEGER NOT NULL,granted INTEGER,source TEXT NOT NULL,observed INTEGER NOT NULL,PRIMARY KEY(user_id,role));
				CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,code TEXT NOT NULL,body TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS streaks(user_id TEXT PRIMARY KEY,streak INTEGER NOT NULL,best INTEGER NOT NULL,observed INTEGER NOT NULL);`);
			if (!exists)
				this.transaction(() => {
					this.setMeta("identity", randomUUID());
					this.setMeta("overlayKey", randomBytes(32).toString("hex"));
					this.setMeta("createdAt", Date.now());
					this.setMeta("settings", model.settings());
					this.db.exec("PRAGMA user_version=1");
				});
			if (fs.existsSync(marker) && JSON.parse(fs.readFileSync(marker)).id !== this.meta("identity"))
				throw Error("Идентификатор базы не совпадает. Данные не заменены.");
			if (!fs.existsSync(marker)) atomic(marker, JSON.stringify({ version: 1, id: this.meta("identity") }));
		} catch (e) {
			this.db.close();
			throw e;
		}
	}
	transaction(fn) {
		if (this.inTransaction) return fn();
		this.db.exec("BEGIN IMMEDIATE");
		this.inTransaction = true;
		try {
			const value = fn();
			this.db.exec("COMMIT");
			return value;
		} catch (e) {
			this.db.exec("ROLLBACK");
			throw e;
		} finally {
			this.inTransaction = false;
		}
	}
	meta(key, fallback = null) {
		const r = this.db.prepare("SELECT value FROM meta WHERE key=?").get(key);
		return r ? JSON.parse(r.value) : fallback;
	}
	setMeta(key, value) {
		this.db
			.prepare("INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
			.run(key, JSON.stringify(value));
	}
	settings() {
		return model.settings(this.meta("settings"));
	}
	saveSettings(input) {
		const current = this.settings();
		// Adding a block never restores checkboxes from a previous rendering of the editor.
		const added = (input.commandBlocks || []).filter(b => !current.commandBlocks.some(c => c.trigger === b.trigger));
		const next = model.settings({ ...current, ...input,
			blocks: input.blocks ?? [...current.blocks, ...added.map(b => "command:" + String(b.trigger).trim().toLowerCase())],
			streaks: { ...current.streaks, ...input.streaks },
			summaryTemplate: { ...current.summaryTemplate, ...input.summaryTemplate },
			finale: require("../overlay/finale.js").merge(current.finale, input.finale),
		});
		const templates = require("../overlay/templates.js");
		for (const [kind, inputStyle] of [
			["summary", input.summaryTemplate && next.summaryTemplate],
			["board", input.streaks?.template && next.streaks.template],
			...(input.commands ? next.commands.map(rule => ["board", rule.board.template]) : []),
		]) {
			const error = templates.problem(inputStyle, kind);
			if (error) throw Error(error);
		}
		this.setMeta("settings", next);
		return next;
	}
	claim(id, at) {
		if (!id || typeof id !== "string" || id.length > 200) throw Error("Нет ID события");
		return this.db.prepare("INSERT OR IGNORE INTO seen VALUES(?,?)").run(id, at).changes > 0;
	}
	user(v, at = Date.now()) {
		if (!v?.id) throw Error("Нет ID пользователя");
		this.db
			.prepare(
				`INSERT INTO users(id,login,name,last_seen) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET login=excluded.login,name=excluded.name,last_seen=MAX(users.last_seen,excluded.last_seen)`,
			)
			.run(
				String(v.id),
				String(v.login || v.id).slice(0, 100),
				String(v.name || v.login || v.id).slice(0, 100),
				at,
			);
	}
	addCount(sid, uid, key, amount) {
		if (!["messages", "presence", "gifts"].includes(key) || !Number.isSafeInteger(amount) || amount < 0)
			throw Error("Неверный счётчик");
		this.db
			.prepare(
				`INSERT INTO counts(session_id,user_id,${key}) VALUES(?,?,?) ON CONFLICT(session_id,user_id) DO UPDATE SET ${key}=${key}+excluded.${key}`,
			)
			.run(sid, uid, amount);
	}
	addTerm(sid, kind, term, label, image = "") {
		this.db
			.prepare(
				"INSERT INTO terms VALUES(?,?,?,?,?,1) ON CONFLICT(session_id,kind,term) DO UPDATE SET count=count+1",
			)
			.run(sid, kind, term, label, image);
	}
	log(code, body = {}) {
		this.db
			.prepare("INSERT INTO history(at,code,body) VALUES(?,?,?)")
			.run(Date.now(), code, JSON.stringify(body));
	}
	history() {
		return this.db
			.prepare("SELECT * FROM history ORDER BY id DESC LIMIT 200")
			.all()
			.map((r) => ({ ...r, body: JSON.parse(r.body) }));
	}
	backup() {
		const dir = path.join(this.root, "backups");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `stats-${Date.now()}-${randomUUID().slice(0, 8)}.sqlite`);
		this.db.prepare("VACUUM INTO ?").run(file);
		return file;
	}
	close() {
		this.db.close();
	}
}
module.exports = { Store, atomic, selectProfile };
