(function (root) {
	const LIMIT = 32768;
	const rowFields = { rank: "Место", name: "Ник или название", value: "Результат", avatar: "Адрес картинки", initial: "Первая буква" };
	const blockFields = { block: "Название блока", key: "Тип блока", index: "Номер на странице", count: "Строк в блоке", empty: "Текст пустого блока" };
	const fields = {
		board: { title: "Заголовок", subtitle: "Метрика", command: "Команда", note: "Подпись", count: "Число строк", empty: "Если нет данных" },
		summary: { title: "Название итогов", page: "Страница", pages: "Всего страниц" },
	};
	// A saved draft stays available when the user switches back to the built-in style.
	function settings(input) {
		const code = key => typeof input?.[key] === "string" ? input[key].slice(0, LIMIT) : "";
		return { mode: input?.mode === "custom" ? "custom" : "template", html: code("html"), css: code("css") };
	}
	// Only send the selected design to the browser source.
	function active(template) {
		return template?.mode === "custom" ? template : undefined;
	}
	// Parse once per render. Viewer data is never parsed as markup or template syntax.
	function parse(html, kind) {
		const root = [], stack = [{ key: "", nodes: root }];
		let offset = 0;
		for (const match of html.matchAll(/\{\{\s*([#/]?)([\w]+)\s*\}\}/g)) {
			const [, op, key] = match, scope = stack.at(-1);
			scope.nodes.push(html.slice(offset, match.index));
			offset = match.index + match[0].length;
			if (op === "#") {
				const expected = kind === "summary" && !scope.key ? "blocks" : "rows";
				if (key !== expected || scope.key === "rows") throw Error("Проверьте вложенность " + match[0]);
				const section = { key, nodes: [] };
				scope.nodes.push(section);
				stack.push(section);
			} else if (op === "/") {
				if (key !== scope.key) throw Error("Нет парного начала для " + match[0]);
				stack.pop();
			} else {
				const allowed = Object.hasOwn(fields[kind], key) ||
					(kind === "summary" && scope.key && Object.hasOwn(blockFields, key)) ||
					(scope.key === "rows" && Object.hasOwn(rowFields, key));
				if (!allowed) throw Error("Проверьте переменную и её расположение: " + match[0]);
				scope.nodes.push({ key });
			}
		}
		if (stack.length > 1) throw Error("Добавьте {{/" + stack.at(-1).key + "}}");
		root.push(html.slice(offset));
		return root;
	}
	// Validate only the active mode so an unfinished draft can be put aside.
	function problem(input, kind) {
		if (!active(input)) return "";
		if (!input.html.trim()) return "Добавьте HTML или выберите готовый шаблон.";
		try { parse(input.html, kind); }
		catch (error) { return error.message; }
		return "";
	}
	// Keep text safe both in elements and quoted attributes.
	function escape(value) {
		return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
	}
	// Preserve zero, signs, percentages and the preformatted values produced by the engine.
	function rows(data, avatars = true) {
		return data.slice(0, 10).map((item, i) => {
			const name = item.name || item.login || "";
			return {
				rank: i + 1, name, initial: [...name][0]?.toUpperCase() || "?",
				avatar: avatars && /^https:\/\/static-cdn\.jtvnw\.net\//i.test(item.avatar) ? item.avatar : "",
				value: item.value ?? (item.streak != null ? Number(item.streak).toLocaleString("ru") : ""),
			};
		});
	}
	// Fetch only the validated Twitch avatar outside the opaque sandbox, once per URL.
	const images = new Map();
	function avatarData(url) {
		if (!/^https:\/\/static-cdn\.jtvnw\.net\//i.test(url)) return Promise.resolve("");
		const cached = images.get(url);
		if (cached && cached.until > Date.now()) return cached.promise;
		if (images.size >= 48) images.delete(images.keys().next().value);
		const entry = {value: '', until: Date.now() + 60000};
		entry.promise = (async () => {
			try {
				const response = await fetch(url, {credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(4000)});
				const type = (response.headers.get('content-type') || '').split(';')[0];
				if (!response.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return '';
				const reader = response.body.getReader(), chunks = [];
				let size = 0;
				for (;;) {
					const {done, value} = await reader.read();
					if (done) break;
					size += value.length;
					if (size > 524288) { await reader.cancel(); return ''; }
					chunks.push(value);
				}
				const encoded = await new Promise((resolve, reject) => {
					const file = new FileReader();
					file.onload = () => resolve(file.result);
					file.onerror = reject;
					file.readAsDataURL(new Blob(chunks, {type}));
				});
				entry.value = encoded;
				entry.until = Date.now() + 3600000;
				return encoded;
			} catch { return ''; }
		})();
		images.set(url, entry);
		return entry.promise;
	}
	// The page controls layout; every repeated block gets the standard stagger even on late joins.
	function expand(nodes, values, phase, picture) {
		return nodes.map(node => {
			if (typeof node === "string") return node;
			if (node.key === "avatar") return picture(values.avatar);
			if (!node.nodes) return escape(values[node.key]);
			return values[node.key].map((item, i) => {
				const content = expand(node.nodes, { ...values, ...item }, phase, picture);
				if (node.key !== "blocks") return content;
				const delay = phase == null ? "" : ` style="animation-delay:${i * 3000 - phase}ms"`;
				return `<section class="stats-block"${delay}>${content}</section>`;
			}).join("");
		}).join("");
	}
	// The final screen also accepts legacy static HTML (including unrelated template syntax).
	function finale(html, blocks) {
		return html.replace(/\{\{\s*(\w+)\s*\}\}/g, (token, key) =>
			Object.hasOwn(blocks, key) ? escape(blocks[key].enabled ? blocks[key].text : "") : token);
	}
	// The sandbox never receives the OBS token or access to application APIs.
	function documentHtml(html, css) {
		return `<!doctype html>
<html lang="ru" class="stats-screen">
	<head>
		<meta charset="UTF-8">
		<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
		<style>
			:where(.stats-screen) {
				margin: 0;
				width: 100%;
				height: 100%;
				overflow: hidden;
				background: transparent;
				color: white;
				font-family: 'Segoe UI', sans-serif;
			}
${css.replace(/<\/style/gi, "<\\/style")}
		</style>
	</head>
	<body class="stats-screen">
${html}
	</body>
</html>`;
	}
	// Do not restart animations or re-request images when dragging an unchanged design.
	function mount(host, html, css, title, avatars = true) {
		const srcdoc = documentHtml(html, css);
		if (host.firstElementChild?.srcdoc === srcdoc) return host.firstElementChild;
		const frame = host.ownerDocument.createElement("iframe");
		frame.title = title;
		frame.className = avatars ? "stats-template-frame" : "finale-custom__frame";
		frame.tabIndex = -1;
		frame.setAttribute("sandbox", "");
		frame.setAttribute("referrerpolicy", "no-referrer");
		frame.srcdoc = srcdoc;
		host.replaceChildren(frame);
		return frame;
	}
	// Numeric CSS variables come only from the bounded editor fields.
	function render(host, kind, style, values, phase) {
		const { html, css } = kind === "summary" ? style.summaryTemplate : style.template;
		const animation = phase == null ? "" : `
			.stats-block {
				animation: stats-enter 700ms steps(7) backwards;
			}
			@keyframes stats-enter {
				from {
					filter: blur(8px);
					opacity: 0;
				}
				to {
					filter: none;
					opacity: 1;
				}
			}
			@media screen and (prefers-reduced-motion: reduce) {
				.stats-block {
					animation-duration: 1ms;
				}
			}`;
		const variables = `
			:root {
				--accent: ${style.accent};
				--background: ${style.background}${Math.round(style.opacity * 255 / 100).toString(16).padStart(2, "0")};
				--text: ${style.color || "#f4f8f7"};
				--size: ${style.fontSize}px;
				--width: ${style.summaryWidth ?? 100}%;
				--radius: ${style.radius ?? 8}px;
				--border: ${style.border ?? 2}px;
				--portrait: ${style.avatars === false ? "none" : "grid"};
			}`;
		const nodes = parse(html, kind), pending = new Set(), started = Date.now();
		const sheet = variables + animation + "\n" + css;
		// Bound repeated image placeholders and repaint only once, even for a full page.
		const paint = elapsed => {
			let budget = 12 * 1024 * 1024;
			const content = expand(nodes, values, phase == null ? null : phase + elapsed, url => {
				if (!url) return "";
				const entry = images.get(url);
				if (entry?.value && entry.until > Date.now()) {
					budget -= entry.value.length;
					return budget >= 0 ? entry.value : "";
				}
				pending.add(url);
				return "";
			});
			return mount(host, content, sheet, values.title);
		};
		const frame = paint(0);
		const token = Symbol();
		frame.pendingAvatars = token;
		if (pending.size) void Promise.all([...pending].map(avatarData)).then(results => {
			if (!results.some(Boolean) || frame.parentNode !== host || frame.pendingAvatars !== token || frame.dataset.exit) return;
			paint(Date.now() - started);
			host.dispatchEvent(new Event("avatarsready"));
		});
	}
	// Both the editor and OBS pass just one page of public summary results.
	function summary(host, style, title, cards, page, pages, phase) {
		const blocks = cards.slice(0, 3).map((card, i) => ({
			block: card.title, key: card.key, index: i + 1, rows: rows(card.rows),
			count: card.rows.length, empty: card.rows.length ? "" : "Пока нет данных",
		}));
		render(host, "summary", style, { title, page, pages, blocks }, phase);
	}
	const api = { LIMIT, settings, active, problem, fields, rowFields, blockFields, rows, render, summary, documentHtml, finale, mount };
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.StatsTemplates = api;
})(globalThis);
