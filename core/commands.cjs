const { settings: boardSettings } = require("../overlay/streaks.js");
const clean = (text) => String(text ?? "").replace(/[\s\u034f]+$/u, "").trim().toLowerCase();
const valid = /^![\p{L}\p{N}_-]{1,30}$/u;
const key = (trigger) => "command:" + trigger;

// A leaderboard command must never double as a measured command or a streak trigger.
function rules(input = [], streaks) {
	const commands = [], used = new Set([streaks.command]);
	for (const item of input) {
		const trigger = clean(item.trigger), command = clean(item.board?.command);
		if (!valid.test(trigger) || !valid.test(command)) throw Error("Команды должны начинаться с ! и содержать до 30 букв, цифр, _ или дефисов.");
		for (const name of [trigger, command]) {
			if (used.has(name)) throw Error("Команда уже занята: " + name);
			used.add(name);
		}
		const bots = [...new Set(clean(item.bots).split(/[\s,;]+/).map(name => name.replace(/^@/, "")).filter(Boolean))];
		if (bots.some(name => !/^[a-z0-9_]{1,25}$/.test(name))) throw Error("Проверьте логины ботов Twitch.");
		commands.push({
			trigger, bots: bots.join(", "), hint: String(item.hint || "").trim().slice(0, 80),
			metric: ["number", "percent"].includes(item.metric) ? item.metric : "count",
			ascending: item.ascending === true,
			board: boardSettings({ ...item.board, command, title: String(item.board?.title || "").trim() || "Топ-10 · " + trigger }),
		});
	}
	return commands;
}

// Summary-only entries read usage counts unless a numeric tracker is configured.
function blocks(input = []) {
	const used = new Set();
	return input.map(item => {
		const trigger = clean(item.trigger), limit = Number(item.limit);
		if (!valid.test(trigger)) throw Error("Укажите команду для итогов, например !обнять.");
		if (used.has(trigger)) throw Error("В итогах уже есть " + trigger);
		if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw Error("Для топа выберите от 1 до 10 мест.");
		used.add(trigger);
		return { trigger, limit, title: String(item.title || "").trim().slice(0, 60) || trigger };
	});
}

// Count only the first command token. Neither arguments nor responses go into storage.
function record(db, event, session, at, settings) {
	if (!session) return;
	const text = clean(event.message?.text);
	const trigger = text.split(/\s+/u, 1)[0];
	if (!valid.test(trigger)) return;
	db.prepare("INSERT INTO command_counts VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET uses=uses+1")
		.run(trigger, session, event.chatter_user_id);
	const rule = settings.commands.find(c => c.trigger === trigger);
	// Only a tracked count changes its ranking immediately; numbers wait for a reply.
	if (!rule || rule.metric === "count") return Boolean(rule);
	// Two unanswered calls are indistinguishable unless Twitch supplies the reply ID.
	db.prepare(`INSERT INTO command_attempts(id,trigger,metric,session_id,user_id,at) VALUES(?,?,?,?,?,?)
		ON CONFLICT(trigger,metric,session_id,user_id) DO UPDATE SET reason='repeat'
		WHERE score IS NULL AND excluded.at <= command_attempts.at + 20000`)
		.run(event.message_id, trigger, rule.metric, session, event.chatter_user_id, at);
}

// Ignore numbers inside logins, URLs and unrelated text such as "топ-10".
function extract(text, metric) {
	const pattern = /(?<![\p{L}\p{N}_.,+−-])([+−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?)(?![\p{L}\p{N}_]|[.,]\d)(\s*%)?/gu;
	const values = text.replace(/https?:\/\/\S+/gu, " ").matchAll(pattern);
	const percent = metric === "percent";
	const matches = [...values].filter(m => Boolean(m[2]) === percent);
	if (matches.length !== 1) return { reason: matches.length ? "ambiguous" : "missing" };
	const raw = matches[0][1].replace(/\s/g, "").replace("−", "-").replace(",", ".");
	const score = Number(raw), fraction = raw.split(".")[1]?.replace(/0+$/, "");
	// Never silently round a result in SQLite or display a different value in the top.
	if (!Number.isSafeInteger(Math.trunc(score)) ||
		(fraction && (fraction.length > 4 || !score.toFixed(fraction.length).endsWith("." + fraction)))) {
		return { reason: "precision" };
	}
	return { score, percent: Number(percent) };
}

// Only the channel owner or the explicitly selected sender can settle a pending request.
function settle(db, event, session, at, settings) {
	if (!session || !settings.commands.length) return false;
	const sender = clean(event.chatter_user_login);
	const trusted = settings.commands.filter(c => c.metric !== "count" &&
		(event.chatter_user_id === event.broadcaster_user_id || c.bots.split(", ").includes(sender)));
	if (!trusted.length) return false;
	const text = clean(event.message?.text), parent = event.reply?.parent_message_id;
	if (text.startsWith("!")) return false;
	const pending = db.prepare("SELECT p.*,u.login,u.name FROM command_attempts p JOIN users u ON u.id=p.user_id WHERE score IS NULL AND session_id=? AND at BETWEEN ? AND ? ORDER BY at DESC")
		.all(session, at - 20000, at);
	const candidates = [];
	for (const request of pending) {
		const rule = trusted.find(c => c.trigger === request.trigger && c.metric === request.metric);
		if (!rule || (parent ? parent !== request.id : request.reason === "repeat")) continue;
		const hint = rule.hint.toLowerCase();
		let body = text, named = false;
		for (const name of new Set([request.login, request.name])) {
			const token = clean(name);
			if (!token) continue;
			const pattern = new RegExp("(?<![\\p{L}\\p{N}_])@?" + RegExp.escape(token) + "(?![\\p{L}\\p{N}_])", "gu");
			if (pattern.test(body)) {
				named = true;
				body = body.replace(pattern, " ");
			}
		}
		if (!parent && !named) continue;
		const result = hint && !text.includes(hint) ? { reason: "hint" } : extract(body, rule.metric);
		candidates.push({ request, result });
	}
	if (!candidates.length) return false;
	const matches = candidates.filter(c => c.result.score !== undefined);
	const explain = db.prepare("UPDATE command_attempts SET reason=? WHERE id=? AND score IS NULL");
	if (matches.length !== 1) {
		for (const { request, result } of candidates) explain.run(result.reason || "conflict", request.id);
		return true;
	}
	const { request, result } = matches[0];
	db.prepare("UPDATE command_attempts SET score=?,percent=?,reason='' WHERE id=? AND score IS NULL")
		.run(result.score, result.percent, request.id);
	return true;
}

// Keep a reason for incomplete results without storing any chat messages.
function issues(engine, rule, query) {
	if (rule.metric === "count") return [];
	const { sql, args } = engine.selection(query);
	const reasons = {
		repeat: "Команду повторили до ответа, не удалось определить первый результат",
		timeout: "Нет ответа с ником от владельца или указанных ботов за 20 секунд",
		ambiguous: "В ответе несколько чисел",
		missing: rule.metric === "percent" ? "В ответе нет процента" : "В ответе нет числа без %",
		precision: "Число нельзя сохранить без потери точности",
		hint: "Ответ без обязательной фразы",
		conflict: "Ответ подходит к нескольким запросам",
	};
	const excluded = engine.exclusions(), totals = new Map();
	const rows = engine.store.db.prepare("SELECT u.login,a.reason FROM command_attempts a JOIN users u ON u.id=a.user_id WHERE trigger=? AND metric=? AND score IS NULL AND at<? AND " + sql)
		.all(rule.trigger, rule.metric, engine.now() - 20000, ...args);
	for (const row of rows) {
		if (excluded.has(clean(row.login))) continue;
		totals.set(row.reason, (totals.get(row.reason) || 0) + 1);
	}
	return [...totals].map(([reason, count]) => rule.trigger + " · " + reasons[reason] + ": " + count);
}

// Reduce per-stream values before ranking so each viewer occupies only one place.
function ranking(engine, rule, query, limit = 10) {
	const { sql, args } = engine.selection(query);
	const counted = rule.metric === "count", ascending = rule.ascending && !counted;
	const aggregate = counted ? "SUM(uses)" : ascending ? "MIN(score)" : "MAX(score)";
	const excluded = engine.exclusions();
	return engine.store.db.prepare("SELECT u.id,u.login,u.name,u.avatar," + aggregate + " AS result, " + (counted ? "0" : "percent") + " AS is_percent FROM " +
		(counted ? "command_counts" : "command_attempts") + " c JOIN users u ON u.id=c.user_id WHERE trigger=? AND " +
		(counted ? "" : "metric=? AND score IS NOT NULL AND ") + sql + " GROUP BY u.id ORDER BY result " + (ascending ? "ASC" : "DESC") + ",u.login COLLATE NOCASE,u.id")
		.all(rule.trigger, ...(counted ? [] : [rule.metric]), ...args)
		.filter(u => !excluded.has(clean(u.login))).slice(0, limit)
		.map(u => ({ ...u, avatar: /^https:\/\/static-cdn\.jtvnw\.net\//i.test(u.avatar) ? u.avatar : "",
			value: u.result.toLocaleString("ru", { maximumFractionDigits: 4 }) + (u.is_percent ? "%" : "") }));
}

module.exports = { rules, blocks, key, record, settle, issues, ranking };
