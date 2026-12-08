(function (root) {
	const LIMIT = 200000;
	const BLOCKS = [
		{ key: "stamp", label: "Верхняя плашка", text: "ЭФИР ПРОЙДЕН", max: 60 },
		{ key: "title", label: "Заголовок", text: "СПАСИБО\nЗА СТРИМ!", max: 100 },
		{ key: "subtitle", label: "Подзаголовок", text: "Чат прекрасен. Здравый смысл не сохранился.", max: 180 },
		{ key: "pink", label: "Розовый стикер", text: "ХАРИЗМА +999", max: 50 },
		{ key: "yellow", label: "Жёлтый стикер", text: "ЛОГИКА В AFK", max: 50 },
		{ key: "cyan", label: "Мятный стикер", text: "ВЫ ЛУЧШИЕ", max: 50 },
		{ key: "footer", label: "Нижняя подпись", text: "Продолжение следует. Сначала водички.", max: 160 },
	];
	// Both the editor and OBS use identical defaults and bounded saved content.
	function settings(value = {}) {
		const v = value && typeof value === "object" ? value : {};
		return {
			enabled: v.enabled !== false,
			mode: v.mode === "custom" ? "custom" : "template",
			decoration: v.decoration !== false,
			blocks: Object.fromEntries(BLOCKS.map(({ key, text, max }) => [key, {
				enabled: v.blocks?.[key]?.enabled !== false,
				text: String(v.blocks?.[key]?.text ?? text).slice(0, max),
			}])),
			html: String(v.html ?? "").slice(0, LIMIT),
			css: String(v.css ?? "").slice(0, LIMIT),
		};
	}
	// Partial preference saves retain the other template and all hidden blocks.
	function merge(current, input = {}) {
		const old = settings(current), patch = input && typeof input === "object" ? input : {};
		for (const key of ["html", "css"]) {
			if (patch[key] !== undefined && (typeof patch[key] !== "string" || patch[key].length > LIMIT))
				throw Error("HTML и CSS: не больше 200 000 символов в каждом поле.");
		}
		return settings({ ...old, ...patch, blocks: Object.fromEntries(BLOCKS.map(({ key }) =>
			[key, { ...old.blocks[key], ...patch.blocks?.[key] }])) });
	}
	// No scripts, network, forms or privileged app APIs are available inside the sandbox.
	function documentHtml(html, css) {
		return `<!doctype html>
<html lang="ru">
	<head>
		<meta charset="UTF-8">
		<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
		<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; color: white; font-family: 'Segoe UI', sans-serif; }
${css.replace(/<\/style/gi, "<\\/style")}
		</style>
	</head>
	<body>
${html}
	</body>
</html>`;
	}
	// Text stays text; disabled or empty pieces leave no reserved space.
	function render(host, input) {
		const s = settings(input), doc = host.ownerDocument;
		host.replaceChildren();
		host.hidden = !s.enabled || (s.mode === "custom" ? !s.html.trim() : !Object.values(s.blocks).some(b => b.enabled && b.text.trim()));
		host.className = s.mode === "custom" ? "finale-custom" : "finale" + (s.decoration ? " arcade-frame" : " finale--quiet");
		if (host.hidden) return false;
		if (s.mode === "custom") {
			const frame = doc.createElement("iframe");
			frame.className = "finale-custom__frame";
			frame.title = "Экран Спасибо";
			frame.setAttribute("sandbox", "");
			frame.setAttribute("referrerpolicy", "no-referrer");
			frame.srcdoc = documentHtml(s.html, s.css);
			host.append(frame);
			return true;
		}
		let stickers;
		for (const { key } of BLOCKS) {
			const block = s.blocks[key];
			if (!block.enabled || !block.text.trim()) continue;
			const sticker = ["pink", "yellow", "cyan"].includes(key), el = doc.createElement(sticker ? "li" : "div");
			el.className = sticker ? `finale__sticker finale__sticker--${key}` : `finale__${key}`;
			el.dataset.finaleBlock = key;
			el.textContent = block.text;
			if (sticker && !stickers) {
				stickers = doc.createElement("ul");
				stickers.className = "finale__stickers";
				host.append(stickers);
			}
			(sticker ? stickers : host).append(el);
		}
		fit(host);
		return true;
	}
	// Fit long edited labels inside the fixed broadcast canvas without clipping text.
	function fit(host) {
		const win = host.ownerDocument.defaultView;
		const labels = [...host.querySelectorAll("[data-finale-block]")];
		for (const el of labels) {
			let size = parseFloat(win.getComputedStyle(el).fontSize);
			while (size > 16 && el.scrollWidth > el.clientWidth + 1)
				el.style.fontSize = --size + "px";
		}
		const fits = () => {
			const style = win.getComputedStyle(host), children = [...host.children];
			const height = children.reduce((sum, el) => {
				const childStyle = win.getComputedStyle(el);
				return sum + el.offsetHeight + parseFloat(childStyle.marginTop) + parseFloat(childStyle.marginBottom);
			}, 0) + Math.max(0, children.length - 1) * parseFloat(style.rowGap);
			return height <= host.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
		};
		for (let step = 0; step < 100 && !fits(); step++) {
			for (const el of labels) el.style.fontSize = Math.max(16, parseFloat(win.getComputedStyle(el).fontSize) - 1) + "px";
		}
	}
	const api = { settings, merge, render, documentHtml, BLOCKS, LIMIT };
	if (typeof module !== "undefined") module.exports = api;
	else root.StatsFinale = api;
})(globalThis);
