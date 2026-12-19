(function (root) {
	const templates = typeof module === "object" && module.exports ? require("./templates.js") : root.StatsTemplates;
	// Reserve space for all ten places independent of the current number of viewers.
	const boardHeight = size => 210 + Math.max(44, size + 18) * 10;
	// One layout contract is shared by the editor, persistence and OBS renderer.
	function settings(v = {}) {
		const num = (key, fallback, min, max) => Math.round(Math.max(min, Math.min(max, v[key] !== undefined && Number.isFinite(Number(v[key])) ? Number(v[key]) : fallback)));
		const color = (key, fallback) => /^#[a-f0-9]{6}$/i.test(v[key] || "") ? v[key] : fallback;
		const command = String(v.command ?? "!стрики").trim().toLocaleLowerCase("ru");
		const width = num("width", 540, 360, 1000), fontSize = num("fontSize", 28, 20, 40);
		const height = boardHeight(fontSize);
		const maxScale = Math.min(200, Math.floor(192000 / width), Math.floor(108000 / height));
		const scale = num("scale", 100, 25, maxScale);
		return {
			enabled: v.enabled !== false,
			command: /^![\p{L}\p{N}_-]{1,30}$/u.test(command) ? command : "!стрики",
			duration: num("duration", 30, 5, 300),
			cooldown: num("cooldown", 60, 0, 3600),
			x: num("x", 1320, 0, Math.floor(1920 - width * scale / 100)),
			y: num("y", 90, 0, Math.floor(1080 - height * scale / 100)),
			width, fontSize, scale,
			title: String(v.title ?? "Топ-10 стриков").trim().slice(0, 60) || "Топ-10 стриков",
			accent: color("accent", "#78dec5"),
			color: color("color", "#f4f8f7"),
			background: color("background", "#182320"),
			opacity: num("opacity", 94, 0, 100),
			border: num("border", 2, 0, 8),
			radius: num("radius", 8, 0, 40),
			avatars: v.avatars !== false,
			template: templates.settings(v.template),
		};
	}
	// Render untrusted display names only through text nodes.
	function render(host, rows, input, leaderboard) {
		const s = settings(input), doc = host.ownerDocument;
		const node = (name, text, tag = "div") => {
			const el = doc.createElement(tag);
			el.className = "streak-board__" + name;
			if (text !== undefined) el.textContent = text;
			return el;
		};
		host.classList.add("streak-board");
		Object.assign(host.style, { left: s.x + "px", top: s.y + "px", width: s.width + "px", transform: `scale(${s.scale / 100})`, transformOrigin: "top left" });
		for (const [key, value] of Object.entries({ accent: s.accent, color: s.color, background: s.background + Math.round(s.opacity * 2.55).toString(16).padStart(2, "0"), size: s.fontSize + "px", row: Math.max(44, s.fontSize + 18) + "px", border: s.border + "px", radius: s.radius + "px" })) host.style.setProperty("--streak-" + key, value);
		const custom = leaderboard?.trigger;
		const subtitle = custom ? (leaderboard.metric === "count" ? "Использований" : "Первый результат") : "Эфиров подряд";
		const note = custom ? "За текущий эфир" : "По последним сообщениям Twitch";
		const empty = custom ? "Пока нет результатов" : "Пока никто не поделился стриком";
		const useCode = !!templates.active(s.template) && !templates.problem(s.template, "board");
		host.classList.toggle("streak-board--custom", useCode);
		host.style.height = useCode ? boardHeight(s.fontSize) + "px" : "";
		if (useCode) {
			const results = templates.rows(rows, s.avatars);
			templates.render(host, "board", s, {
				title: s.title, subtitle, note, command: custom || s.command,
				rows: results, count: results.length, empty: results.length ? "" : empty,
			});
			return;
		}
		const list = node("list", undefined, "ol");
		for (const [index, user] of rows.slice(0, 10).entries()) {
			const row = node("row", undefined, "li");
			row.append(node("rank", String(index + 1)));
			if (s.avatars) {
				const avatar = node("avatar", String(user.name || user.login || "?").slice(0, 1).toUpperCase());
				if (/^https:\/\/static-cdn\.jtvnw\.net\//i.test(user.avatar || "")) {
					const img = node("image", undefined, "img");
					img.src = user.avatar;
					img.alt = "";
					img.onerror = () => img.remove();
					avatar.append(img);
				}
				row.append(avatar);
			}
			row.append(node("name", user.name || user.login), node("value", user.value ?? Number(user.streak).toLocaleString("ru")));
			list.append(row);
		}
		if (!rows.length) list.append(node("empty", empty));
		host.replaceChildren(node("title", s.title), node("subtitle", subtitle), list, node("note", note));
		for (const el of host.querySelectorAll(".streak-board__value, .streak-board__name, .streak-board__title")) {
			let size = el.classList.contains("streak-board__title") ? s.fontSize + 6 : s.fontSize;
			while (el.clientWidth > 0 && el.scrollWidth > el.clientWidth && size > 12) el.style.fontSize = --size + "px";
		}
	}
	const api = { settings, render, boardHeight };
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.StatsStreaks = api;
})(globalThis);
