const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHash, timingSafeEqual, randomUUID } = require("node:crypto");
const root = path.join(__dirname, "../overlay");
const PORT = 18859;
class Overlay {
	constructor({ store, engine, port = PORT }) {
		Object.assign(this, { store, engine, port });
		this.clients = new Map();
		this.error = "";
		this.output = null;
		this.streakOutput = null;
		this.lastStreakCommand = -Infinity;
		const hash = createHash("sha256").update(require("../package.json").version);
		for (const f of ["index.html", "source.js", "source.css", "timeline.js", "streaks.js", "streaks.css", "arcade.css", "finale.css", "finale.js"])
			hash.update(fs.readFileSync(path.join(root, f)));
		this.build = hash.digest("hex").slice(0, 16);
	}
	url() {
		return `http://127.0.0.1:${this.port}/overlay#${this.store.meta("overlayKey")}`;
	}
	view() {
		return {
			url: this.url(),
			error: this.error,
			visible: !!this.output,
			streakVisible: !!this.activeStreaks(),
			obsClients: [...this.clients.values()].filter(
				(c) => c.build === this.build && Date.now() - c.at < 12000,
			).length,
		};
	}
	show(query) {
		const cards = this.engine.overlayCards(query);
		if (!cards.length) throw Error("Нет блоков для показа. Выберите блоки с данными в настройках оверлея.");
		this.output = {
			id: randomUUID(),
			startedAt: Date.now(),
			cards,
			style: this.store.settings(),
			title:
				query.sessionId && query.sessionId !== "all"
					? this.engine.sessions().find((s) => s.id === query.sessionId)?.title || "Итоги эфира"
					: query.from || query.to
						? "Итоги выбранных эфиров"
						: "Итоги канала",
		};
	}
	hide() {
		this.output = null;
	}
	// Resolve the observed live session here, never from the editor's date filters.
	toggleLiveSummary() {
		if (this.output) this.hide();
		else {
			const sessionId = this.engine.observing && this.engine.current?.sessionId;
			if (!sessionId) throw Error("Текущий эфир не обнаружен. Проверьте подключение и сбор статистики.");
			this.show({ sessionId });
		}
		return this.view();
	}
	// Explicitly show the saved ending without replaying statistics or exposing a draft.
	showFinale() {
		const style = this.store.settings();
		if (!style.finale.enabled) throw Error("Экран Спасибо выключен.");
		if (style.finale.mode === "custom" && !style.finale.html.trim()) throw Error("Добавьте HTML экрана Спасибо.");
		this.output = { id: randomUUID(), startedAt: Date.now(), cards: [], style, title: "" };
	}
	// Public commands share a cooldown and cannot restart an already visible list.
	command(event, now = Date.now()) {
		const s = this.store.settings().streaks;
		const text = String(event.message?.text || "").replace(/[\s\u034f]+$/u, "").trim().toLocaleLowerCase("ru");
		if (!s.enabled || text !== s.command || this.activeStreaks(now) || now - this.lastStreakCommand < s.cooldown * 1000) return false;
		this.showStreaks(now);
		this.lastStreakCommand = now;
		return true;
	}
	showStreaks(now = Date.now()) {
		const style = this.store.settings().streaks;
		this.streakOutput = { id: randomUUID(), startedAt: now, expiresAt: now + style.duration * 1000, style, rows: this.engine.streaks().slice(0, 10) };
	}
	activeStreaks(now = Date.now()) {
		if (this.streakOutput && now >= this.streakOutput.expiresAt) this.streakOutput = null;
		return this.streakOutput;
	}
	hideStreaks() {
		this.streakOutput = null;
	}
	start() {
		this.server = http.createServer((req, res) => {
			res.setHeader("Cache-Control", "no-store");
			res.setHeader("X-Content-Type-Options", "nosniff");
			res.setHeader("Referrer-Policy", "no-referrer");
			res.setHeader(
				"Content-Security-Policy",
				"default-src 'self'; img-src 'self' data: https://static-cdn.jtvnw.net; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src about:; frame-ancestors 'none'",
			);
			const reply = (status, body, type = "text/plain") => {
				res.writeHead(status, { "Content-Type": type });
				res.end(body);
			};
			try {
				if (
					!["GET", "HEAD"].includes(req.method) ||
					![`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(req.headers.host)
				)
					return reply(403, "Forbidden");
				const url = new URL(req.url, "http://127.0.0.1");
				const files = {
					"/overlay": ["index.html", "text/html; charset=utf-8"],
					"/source.js": ["source.js", "text/javascript"],
					"/timeline.js": ["timeline.js", "text/javascript"],
					"/source.css": ["source.css", "text/css"],
					"/streaks.js": ["streaks.js", "text/javascript"],
					"/streaks.css": ["streaks.css", "text/css"],
					"/arcade.css": ["arcade.css", "text/css"],
					"/finale.css": ["finale.css", "text/css"],
					"/finale.js": ["finale.js", "text/javascript"],
				};
				if (files[url.pathname]) {
					const [f, type] = files[url.pathname];
					let body = fs.readFileSync(path.join(root, f));
					if (f === "source.js") body = body.toString().replace("__BUILD__", this.build);
					return reply(200, body, type);
				}
				const token = Buffer.from(req.headers.authorization?.replace(/^Bearer /, "") || ""),
					expected = Buffer.from(this.store.meta("overlayKey"));
				if (token.length !== expected.length || !timingSafeEqual(token, expected))
					return reply(403, "Forbidden");
				if (url.pathname !== "/state") return reply(404, "Not found");
				const id = url.searchParams.get("client"),
					build = url.searchParams.get("build");
				if (!/^[a-z0-9-]{1,80}$/i.test(id || "")) return reply(400, "Invalid client");
				for (const [key, c] of this.clients) if (Date.now() - c.at > 15000) this.clients.delete(key);
				if (url.searchParams.get("preview") !== "1" && (this.clients.size < 50 || this.clients.has(id)))
					this.clients.set(id, { build, at: Date.now() });
				return reply(
					200,
					JSON.stringify(
						build !== this.build
							? { build: this.build, reload: true }
							: { build: this.build, now: Date.now(), output: this.output, streaks: this.activeStreaks() },
					),
					"application/json",
				);
			} catch {
				reply(500, "Unavailable");
			}
		});
		this.server.requestTimeout = 10000;
		this.server.headersTimeout = 10000;
		return new Promise((resolve, reject) => {
			this.server.once("error", (e) => {
				this.error = e.code;
				reject(e);
			});
			this.server.listen(this.port, "127.0.0.1", () => {
				this.port = this.server.address().port;
				resolve();
			});
		});
	}
	close() {
		this.server?.closeAllConnections();
		return new Promise((resolve) => (this.server ? this.server.close(resolve) : resolve()));
	}
}
module.exports = { Overlay, PORT };
