const { randomUUID } = require("node:crypto");
const { BOTS } = require("./model.cjs");
const commands = require("./commands.cjs");
const MERGE_MS = 30 * 60000;
const split = (text) =>
	String(text)
		.toLocaleLowerCase("ru")
		.split(/[\s,;]+/u)
		.filter(Boolean);
const normalizeWord = (word) => String(word).trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
const normalizeLogin = (login) => String(login || "").trim().replace(/^@/, "").toLowerCase();
const person = (e, prefix = "user") => ({
	id: e[prefix + "_id"],
	login: e[prefix + "_login"],
	name: e[prefix + "_name"],
});
const safeAvatar = (value) =>
	/^https:\/\/static-cdn\.jtvnw\.net\//i.test(value || "") ? value : "";
// Global exclusions already ran; keep owner and bot replies available to command tracking.
function viewerWords(event, settings) {
	if (event.chatter_user_id === event.broadcaster_user_id) return false;
	if (Array.isArray(event.badges) && event.badges.some(badge => badge?.set_id === "bot-badge")) return false;
	const login = normalizeLogin(event.chatter_user_login);
	return !settings.commands.some(rule => rule.bots.split(", ").includes(login));
}
// Keep lexical tokens separate from mentions, links and native Twitch emote fragments.
function tokens(message, settings) {
	const stop = new Set(
			split(settings.stopwords).map(normalizeWord),
		),
		words = [],
		emotes = [];
	const fragments = message.fragments?.length
		? message.fragments
		: [{ type: "text", text: message.text || "" }];
	for (const f of fragments) {
		if (f.type === "emote" && f.emote?.id) {
			const id = String(f.emote.id);
			emotes.push({
				id: "twitch:" + id,
				label: f.text,
				image: `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/default/dark/2.0`,
			});
			continue;
		}
		if (f.type !== "text") continue;
		const text = String(f.text || "").replace(
			/https?:\/\/\S+|www\.\S+|@[\p{L}\p{N}_]+/gu,
			" ",
		);
		for (const w of text
			.toLocaleLowerCase("ru")
			.replace(/ё/g, "е")
			.match(/[\p{L}]{3,32}/gu) || [])
			if (!stop.has(w) && !/^(.)\1+$/u.test(w)) words.push(w);
		for (const { segment } of new Intl.Segmenter("en", {
			granularity: "grapheme",
		}).segment(text))
			if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment))
				emotes.push({ id: "unicode:" + segment, label: segment, image: "" });
	}
	return { words, emotes };
}
class Engine {
	constructor(store, { now = Date.now, changed = () => {}, chat = () => {} } = {}) {
		Object.assign(this, { store, now, changed, chat });
		this.followers = new (require("./followers.cjs").Followers)(store, (type, at) => this.sessionFor(type, at));
		this.current = null;
		this.commandRevision = 0;
		this.resetPresence();
		this.observing = false;
	}
	resetPresence() {
		this.sample = null;
		this.onlineUsers = new Set();
	}
	bind(user) {
		const saved = this.store.meta("channel");
		if (saved && saved.id !== user.id)
			throw Error(
				"Эта база принадлежит другому каналу. Войдите прежним владельцем.",
			);
		this.store.setMeta("channel", { id: user.id, login: user.login });
	}
	online(stream, at = this.now()) {
		if (
			!stream?.id ||
			!Number.isFinite(stream.started) ||
			stream.started > at + 60000
		)
			throw Error("Неверные данные эфира");
		const db = this.store.db;
		this.store.transaction(() => {
			const latest = db
				.prepare("SELECT started FROM segments ORDER BY started DESC LIMIT 1")
				.get();
			if (latest && stream.started < latest.started) return;
			let segment = db
				.prepare("SELECT * FROM segments WHERE id=?")
				.get(stream.id);
			if (!segment) {
				const previous = db
					.prepare("SELECT * FROM segments ORDER BY started DESC LIMIT 1")
					.get();
				if (previous && stream.started < previous.started) return;
				if (previous && previous.ended === null) {
					db.prepare(
						"UPDATE segments SET ended=last_seen,confirmed_end=0 WHERE id=?",
					).run(previous.id);
					db.prepare("UPDATE sessions SET ended=? WHERE id=?").run(
						previous.last_seen,
						previous.session_id,
					);
				}
				const gap =
					previous?.ended === null
						? null
						: stream.started - (previous?.ended || 0);
				const join = previous?.confirmed_end && gap >= 0 && gap < MERGE_MS;
				const sid = join ? previous.session_id : randomUUID();
				if (!join)
					db.prepare("INSERT INTO sessions VALUES(?,?,NULL,?)").run(
						sid,
						stream.started,
						String(stream.title || "Эфир").slice(0, 300),
					);
				db.prepare("INSERT INTO segments VALUES(?,?,?,NULL,?,0)").run(
					stream.id,
					sid,
					stream.started,
					at,
				);
				segment = db
					.prepare("SELECT * FROM segments WHERE id=?")
					.get(stream.id);
			}
			db.prepare(
				"UPDATE segments SET ended=NULL,last_seen=?,confirmed_end=0 WHERE id=?",
			).run(at, stream.id);
			db.prepare("UPDATE sessions SET ended=NULL WHERE id=?").run(
				segment.session_id,
			);
			if (stream.title)
				db.prepare("UPDATE sessions SET title=? WHERE id=?").run(
					String(stream.title).slice(0, 300),
					segment.session_id,
				);
			if (this.current?.id !== stream.id) this.resetPresence();
			this.current = { id: stream.id, sessionId: segment.session_id };
			this.observing = true;
		});
		this.changed();
	}
	offline(at = this.now(), confirmed = true) {
		const db = this.store.db,
			current = this.current
				? db.prepare("SELECT * FROM segments WHERE id=?").get(this.current.id)
				: db
						.prepare(
							"SELECT * FROM segments WHERE ended IS NULL ORDER BY started DESC LIMIT 1",
						)
						.get();
		if (current)
			this.store.transaction(() => {
				const known = this.current && this.observing && confirmed;
				const end = known ? at : current.last_seen;
				db.prepare(
					"UPDATE segments SET ended=?,confirmed_end=? WHERE id=?",
				).run(end, known ? 1 : 0, current.id);
				db.prepare("UPDATE sessions SET ended=? WHERE id=?").run(
					end,
					current.session_id,
				);
			});
		this.current = null;
		this.observing = true;
		this.resetPresence();
		this.changed();
	}
	disconnect() {
		this.resetPresence();
		this.observing = false;
	}
	sessionFor(type, at) {
		if (this.observing && this.current) return this.current.sessionId;
		if (type === "raidOut") {
			const recent = this.store.db
				.prepare("SELECT * FROM sessions ORDER BY started DESC LIMIT 1")
				.get();
			if (recent?.ended && at - recent.ended < 120000) return recent.id;
		}
		return "";
	}
	// Known chat bots and exact custom logins share one rule in collection and reports.
	exclusions() {
		return new Set([...BOTS, ...split(this.store.settings().excluded).map(normalizeLogin)]);
	}
	excluded(login) {
		return this.exclusions().has(normalizeLogin(login));
	}
	// Retain stored aggregates so removing an ignored word restores its old counts.
	ignoreWord(value) {
		if (typeof value !== "string") throw Error("Выберите слово из статистики.");
		const word = normalizeWord(value);
		if (!/^[\p{L}]{3,32}$/u.test(word)) throw Error("Выберите одно слово из статистики.");
		const current = this.store.settings();
		if (split(current.stopwords).map(normalizeWord).includes(word)) return false;
		const stopwords = current.stopwords + (current.stopwords.trim() ? ", " : "") + word;
		if (stopwords.length > 12000) throw Error("Игнор-лист заполнен. Освободите место в настройках.");
		this.store.saveSettings({ stopwords });
		this.changed();
		return true;
	}
	presence(users, at = this.now()) {
		if (!this.current || !this.observing || !this.store.settings().collect) {
			this.resetPresence();
			return;
		}
		const excluded = this.exclusions();
		const clean = users.filter((u) => u.id && !excluded.has(normalizeLogin(u.login))),
			next = new Set(clean.map((u) => u.id));
		const elapsed = this.sample ? at - this.sample.at : 0;
		this.store.transaction(() => {
			for (const u of clean) {
				this.store.user(u, at);
				this.store.addCount(this.current.sessionId, u.id, "presence", 0);
				if (
					this.sample?.sessionId === this.current.sessionId &&
					elapsed > 0 &&
					elapsed <= 90000 &&
					this.sample.ids.has(u.id)
				)
					this.store.addCount(
						this.current.sessionId,
						u.id,
						"presence",
						Math.floor(elapsed / 1000),
					);
			}
		});
		this.sample = { at, ids: next, sessionId: this.current.sessionId };
		this.onlineUsers = next;
		this.changed();
	}
	ingest(type, e, id, at = this.now()) {
		if (!this.store.settings().collect) return false;
		const channel = this.store.meta("channel")?.id;
		if (!channel) return false;
		if (
			type === "channel.raid"
				? e.from_broadcaster_user_id !== channel &&
					e.to_broadcaster_user_id !== channel
				: e.broadcaster_user_id !== channel
		)
			return false;
		if (type === "stream.online") {
			return this.store.transaction(() => {
				if (!this.store.claim(id, at)) return false;
				this.online(
					{ id: e.id, started: Date.parse(e.started_at), title: e.title },
					at,
				);
				return true;
			});
		}
		if (type === "stream.offline") {
			return this.store.transaction(() => {
				if (!this.store.claim(id, at)) return false;
				const latest = this.store.db
					.prepare("SELECT started FROM segments ORDER BY started DESC LIMIT 1")
					.get();
				if (!latest || at >= latest.started) this.offline(at);
				return true;
			});
		}
		const result = this.store.transaction(() => {
			const key =
				type === "channel.chat.message"
					? "chat:" + e.message_id
					: type === "channel.follow"
						? "follow:" + e.user_id + ":" + e.followed_at
						: id;
			if (!this.store.claim(key, at)) return false;
			if (type === "channel.chat.notification") {
				const count = e.watch_streak?.streak_count;
				if (e.notice_type !== "watch_streak" || e.chatter_is_anonymous ||
					!e.chatter_user_id || !e.chatter_user_login ||
					(e.source_broadcaster_user_id && e.source_broadcaster_user_id !== channel) ||
					this.excluded(e.chatter_user_login) ||
					!Number.isSafeInteger(count) || count < 1 || count > 1000000) return false;
				if (e.message_id && !this.store.claim("streak:" + e.message_id, at)) return false;
				this.store.user(person(e, "chatter_user"), at);
				this.store.db.prepare(`INSERT INTO streaks VALUES(?,?,?,?)
					ON CONFLICT(user_id) DO UPDATE SET
					streak=CASE WHEN excluded.observed>=streaks.observed THEN excluded.streak ELSE streaks.streak END,
					best=MAX(streaks.best,excluded.best),observed=MAX(streaks.observed,excluded.observed)`)
					.run(e.chatter_user_id, count, count, at);
				return true;
			}
			if (type === "channel.chat.message") {
				if ((e.source_broadcaster_user_id && e.source_broadcaster_user_id !== channel) ||
					!e.message_id || !e.chatter_user_id || !e.chatter_user_login || typeof e.message?.text !== "string") return false;
				const u = person(e, "chatter_user"),
					sid = this.sessionFor("message", at), s = this.store.settings();
				const settled = commands.settle(this.store.db, e, sid, at, s);
				if (settled) this.commandRevision++;
				if (this.excluded(u.login)) return settled;
				this.store.user(u, at);
				this.store.addCount(sid, u.id, "messages", 1);
				if (commands.record(this.store.db, e, sid, at, s)) this.commandRevision++;
				if (!(s.hideCommands && /^\s*[!\/]/u.test(e.message.text))) {
					const parsed = tokens(e.message, s);
					if (parsed.words.length && viewerWords(e, s)) {
						for (const w of parsed.words) this.store.addTerm(sid, "word", w, w);
					}
					for (const em of parsed.emotes)
						this.store.addTerm(sid, "emote", em.id, em.label, em.image);
				}
				return true;
			}
			if (/^channel\.(vip|moderator)\.(add|remove)$/.test(type)) {
				const [, role, action] = type.split(".");
				this.store.user(person(e, "user"), at);
				this.role(e.user_id, role, action === "add", at, "event");
				return true;
			}
			let kind,
				u,
				amount = 1,
				detail = {};
			if (type === "channel.follow") {
				kind = "follow";
				u = person(e, "user");
				this.followers.follow(u, Date.parse(e.followed_at), at);
				at = Date.parse(e.followed_at) || at;
			} else if (type === "channel.subscription.gift") {
				kind = "gift";
				amount = Number(e.total);
				u = e.is_anonymous
					? { id: "anonymous", login: "anonymous", name: "Анонимно" }
					: person(e, "user");
				detail = { tier: e.tier };
			} else if (type === "channel.raid") {
				kind = e.from_broadcaster_user_id === channel ? "raidOut" : "raidIn";
				u = person(
					e,
					kind === "raidIn" ? "from_broadcaster_user" : "to_broadcaster_user",
				);
				amount = Number(e.viewers);
			} else return false;
			if (!Number.isSafeInteger(amount) || amount < 0 || amount > 10000000)
				throw Error("Неверное количество в событии");
			this.store.user(u, at);
			const sid = this.sessionFor(kind, at);
			this.store.db
				.prepare("INSERT INTO events VALUES(?,?,?,?,?,?,?)")
				.run(id, kind, sid, u.id, amount, at, JSON.stringify(detail));
			if (kind === "gift") this.store.addCount(sid, u.id, "gifts", amount);
			return true;
		});
		if (result) {
			if (type === "channel.chat.message" && this.now() - at <= 20000) this.chat(e, at);
			this.changed();
		}
		return result;
	}
	// A lower newly shared streak is valid; missing notifications never imply a reset.
	streaks() {
		const excluded = this.exclusions();
		return this.store.db.prepare(`SELECT s.*,u.login,u.name,u.avatar FROM streaks s
			JOIN users u ON u.id=s.user_id ORDER BY s.streak DESC,u.login COLLATE NOCASE,s.user_id`)
			.all().filter((u) => !excluded.has(normalizeLogin(u.login)))
			.map((u) => ({ ...u, avatar: safeAvatar(u.avatar) }));
	}
	role(uid, role, active, at = this.now(), source = "snapshot") {
		if (!["vip", "moderator"].includes(role)) throw Error("Неизвестная роль");
		const old = this.store.db
			.prepare("SELECT * FROM roles WHERE user_id=? AND role=?")
			.get(uid, role);
		if (old?.active === Number(active)) return;
		const granted = active && source !== "snapshot" ? at : null;
		this.store.db
			.prepare(
				"INSERT INTO roles VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,role) DO UPDATE SET active=excluded.active,granted=excluded.granted,source=excluded.source,observed=excluded.observed",
			)
			.run(uid, role, Number(active), granted, source, at);
		this.store.log(active ? "Роль добавлена" : "Роль снята", {
			userId: uid,
			role,
			source,
		});
	}
	syncRoles(role, users, at = this.now()) {
		this.store.transaction(() => {
			const next = new Set(users.map((u) => u.id));
			for (const u of users) {
				this.store.user(u, at);
				const r = this.store.db
					.prepare("SELECT observed FROM roles WHERE user_id=? AND role=?")
					.get(u.id, role);
				if (!r || r.observed <= at) this.role(u.id, role, true, at);
			}
			for (const r of this.store.db
				.prepare("SELECT user_id,observed FROM roles WHERE role=? AND active=1")
				.all(role))
				if (!next.has(r.user_id) && r.observed <= at)
					this.role(r.user_id, role, false, at);
			this.store.setMeta("roleSnapshotAt:" + role, Math.max(at, Number(this.store.meta("roleSnapshotAt:" + role) || 0)));
		});
		this.changed();
	}
	manualRoleDate({ userId, role, days }) {
		if (!Number.isInteger(days) || days < 0 || days > 36500)
			throw Error("Укажите от 0 до 36500 дней.");
		const changed = this.store.db
			.prepare(
				"UPDATE roles SET granted=?,source=? WHERE user_id=? AND role=? AND active=1",
			)
			.run(this.now() - days * 86400000, "manual", userId, role).changes;
		if (!changed) throw Error("Активная роль не найдена.");
		this.store.log("Дата роли указана вручную", { userId, role, days });
		this.changed();
	}
	sessions() {
		return this.store.db
			.prepare("SELECT * FROM sessions ORDER BY started DESC")
			.all();
	}
	// A merged stream includes on-air segments, never the offline gaps between them.
	sessionSeconds(id) {
		if (!id || id === "all") return null;
		return this.selectionSeconds({ sql: "session_id=?", args: [id] });
	}
	// Use exactly the same session selection for attendance counts and on-air time.
	selectionSeconds({ sql, args }) {
		const now = this.now();
		return this.store.db
			.prepare(`SELECT * FROM segments WHERE ${sql}`)
			.all(...args)
			.reduce((total, segment) => {
				const end = segment.ended ?? (this.observing && this.current?.id === segment.id ? now : segment.last_seen);
				return total + Math.max(0, end - segment.started) / 1000;
			}, 0);
	}
	selection(q = {}) {
		if (q.sessionId && q.sessionId !== "all") {
			if (
				!this.store.db
					.prepare("SELECT id FROM sessions WHERE id=?")
					.get(q.sessionId)
			)
				throw Error("Эфир не найден");
			return { sql: "session_id=?", args: [q.sessionId] };
		}
		if (q.from || q.to) {
			const from = q.from ? Date.parse(q.from + "T00:00:00") : 0,
				to = q.to ? Date.parse(q.to + "T23:59:59.999") : 8640000000000000;
			if (!Number.isFinite(from) || !Number.isFinite(to) || from > to)
				throw Error("Проверьте даты.");
			return {
				sql: "session_id IN (SELECT id FROM sessions WHERE started>=? AND started<=?)",
				args: [from, to],
			};
		}
		return { sql: "1=1", args: [] };
	}
	// The overlay editor needs live status and the period picker, not a historical report.
	reportHeader() {
		return {
			current: this.observing ? this.current : null,
			sessions: this.sessions(),
			collectedSince: this.store.meta("createdAt"),
			observed: this.observing,
		};
	}
	report(q = {}) {
		const db = this.store.db,
			{ sql, args } = this.selection(q);
		const excluded = this.exclusions(),
			ignoredWords = [...new Set(split(this.store.settings().stopwords).map(normalizeWord))],
			singleSession = q.sessionId && q.sessionId !== "all",
			periodSeconds = this.selectionSeconds({ sql, args });
		const users = db
			.prepare(
				`SELECT u.*,SUM(c.messages) messages,SUM(c.presence) presence,SUM(c.gifts) gifts FROM counts c JOIN users u ON u.id=c.user_id WHERE ${sql} GROUP BY u.id`,
			)
			.all(...args);
		const roles = db
			.prepare(
				"SELECT r.*,u.login,u.name,u.avatar FROM roles r JOIN users u ON u.id=r.user_id WHERE active=1 ORDER BY role,login",
			)
			.all();
		const rows = users
			.filter((u) => !excluded.has(normalizeLogin(u.login)))
			.map((u) => {
				const share = periodSeconds > 0 ? u.presence / periodSeconds : null;
				return {
					...u,
					online: this.onlineUsers.has(u.id),
					roles: roles.filter((r) => r.user_id === u.id).map((r) => r.role),
					attendance: share === null ? null : {
						percent: Math.min(100, Math.floor(share * 100)),
						band: share >= 0.6 ? "high" : share >= 0.3 ? "medium" : "low",
					},
				};
			});
		const terms = (kind) => {
			const ignored = kind === "word" ? ignoredWords : [];
			return db
				.prepare(
					`SELECT term,label,image,SUM(count) count FROM terms WHERE kind=? AND ${sql}${ignored.length ? ` AND term NOT IN (${ignored.map(() => "?").join(",")})` : ""} GROUP BY term ORDER BY count DESC,term LIMIT 50`,
				)
				.all(kind, ...args, ...ignored);
		};
		const events = (type) =>
			db
				.prepare(
					`SELECT e.*,u.login,u.name,u.avatar FROM events e JOIN users u ON u.id=e.user_id WHERE type=? AND ${sql} ORDER BY at DESC LIMIT 10000`,
				)
				.all(type, ...args);
		const raids = (type) =>
			db
				.prepare(
					`SELECT u.*,COUNT(*) times,SUM(e.amount) viewers FROM events e JOIN users u ON u.id=e.user_id WHERE type=? AND ${sql} GROUP BY user_id ORDER BY viewers DESC,times DESC,login`,
				)
				.all(type, ...args);
		const follows = events("follow"),
			followerCount = db
				.prepare(
					`SELECT COUNT(*) count FROM events WHERE type='follow' AND ${sql}`,
				)
				.get(...args).count;
		return {
			users: rows,
			gifters: users.filter((u) => u.gifts > 0),
			sessionSeconds: singleSession ? periodSeconds : null,
			periodSeconds,
			roles,
			vipSlots: {
				used: roles.filter((r) => r.role === "vip").length,
				capacity: this.store.settings().vipCapacity,
				checkedAt: this.store.meta("roleSnapshotAt:vip") || null,
			},
			words: terms("word"),
			emotes: terms("emote").slice(0, 5),
			raidsIn: raids("raidIn"),
			raidsInHistory: events("raidIn"),
			raidsOut: raids("raidOut"),
			followers: follows,
			followerChanges: this.followers.report(q),
			followerSnapshotAt: this.store.meta("followerSnapshotAt"),
			gifts: events("gift"),
			totals: {
				messages: rows.reduce((a, u) => a + u.messages, 0),
				presence: rows.reduce((a, u) => a + u.presence, 0),
				gifts: users.reduce((a, u) => a + u.gifts, 0),
				users: rows.length,
				followers: followerCount,
			},
			...this.reportHeader(),
		};
	}
	// Public leaderboard commands follow their configured period, never the editor's date filters.
	commandRows(rule) {
		if (!this.observing || !this.current) return [];
		return commands.ranking(this, rule, { sessionId: this.current.sessionId });
	}
	commandIssues(query, summaryOnly = false) {
		const s = this.store.settings();
		return s.commands.filter(rule => !summaryOnly || s.blocks.includes(commands.key(rule.trigger)))
			.flatMap(rule => commands.issues(this, rule, query));
	}
	// The local editor can preview draft selections; OBS always uses the saved ones.
	overlayCards(query, selection) {
		const r = this.report(query),
			s = this.store.settings(),
			enabled = selection ?? s.blocks,
			channelId = this.store.meta("channel")?.id,
			top = (key, unit) =>
				[...(key === "gifts" ? r.gifters : r.users)]
					// Hide only the channel owner's presence rank; keep the collected statistics intact.
					.filter((u) => u[key] > 0 && (key !== "presence" || u.id !== channelId))
					.sort((a, b) => b[key] - a[key] || a.login.localeCompare(b.login))
					.slice(0, 5)
					.map((u) => ({
						name: u.name,
						value: unit(u[key]),
						avatar: u.avatar,
					}));
		const cards = {
			summary: {
				title: "Итоги",
				rows: [
					{ name: "Сообщений", value: r.totals.messages },
					{ name: "Участников", value: r.totals.users },
					{ name: "Новых фолловеров", value: r.totals.followers },
				],
			},
			messages: {
				title: "Самые разговорчивые",
				rows: top("messages", (n) => n.toLocaleString("ru")),
			},
			presence: {
				title: "Время в чате",
				rows: top("presence", (n) => Math.floor(n / 60) + " мин"),
			},
			words: {
				title: "Слова эфира",
				rows: r.words
					.slice(0, 5)
					.map((w) => ({ name: w.label, value: w.count })),
			},
			emotes: {
				title: "Любимые смайлики",
				rows: r.emotes.map((e) => ({
					name: e.label,
					value: e.count,
					avatar: e.image,
				})),
			},
			raidsIn: {
				title: "Спасибо за рейды",
				rows: r.raidsIn
					.slice(0, 5)
					.map((u) => ({
						name: u.name,
						avatar: u.avatar,
						value: `${u.times} рейд.`,
					})),
			},
			followers: {
				title: "Добро пожаловать",
				rows: r.followers
					.slice(0, 5)
					.map((u) => ({ name: u.name, avatar: u.avatar, value: "" })),
			},
			gifts: {
				title: "Подаренные подписки",
				rows: top("gifts", (n) => n.toLocaleString("ru")),
			},
		};
		for (const block of s.commandBlocks) {
			const key = commands.key(block.trigger);
			if (!enabled.includes(key)) continue;
			const rule = s.commands.find(c => c.trigger === block.trigger) || { trigger: block.trigger, metric: "count" };
			const rows = commands.ranking(this, rule, query, block.limit).map(({ name, avatar, value }) => ({ name, avatar, value }));
			if (rows.length) cards[key] = { title: block.title, rows };
		}
		return s.blockOrder.filter((k) =>
			cards[k] && enabled.includes(k) &&
			(!["gifts", "followers", "raidsIn"].includes(k) || cards[k].rows.length > 0),
		).map((key) => ({
			key,
			...cards[key],
		}));
	}
}
module.exports = { Engine, tokens, safeAvatar, MERGE_MS };
