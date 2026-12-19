const TemplateEditor = (() => {
	let observer, summaryPage = 0, examples = false, period, cachedSummary;
	// Only the current stream is retained. A manual refresh can take a new snapshot.
	function resetSummary() {
		cachedSummary = null;
	}
	// Reuse the in-flight request as well as the result across editor remounts.
	function streamSummary() {
		const { commandBlocks, commands, excluded, stopwords } = state.settings;
		const key = JSON.stringify([period, state.channel?.id, commandBlocks, commands, excluded, stopwords]);
		if (cachedSummary?.key !== key) {
			cachedSummary = { key, result: call("previewSummary", { sessionId: period }) };
		}
		return cachedSummary.result;
	}
	// Keep reference material collapsed until the author needs it.
	function help(kind) {
		return `<div class="b-template__tools">
			<button class="b-button" type="button" data-copy-prompt>${icon("copy")}Копировать промпт</button>
			<button class="b-button" type="button" data-example>${icon("file-code-2")}Вставить пример</button>
			<button class="b-button" type="button" data-variables aria-expanded="false" aria-controls="variables">${icon("braces")}Переменные</button>
		</div>
		<div class="b-template__variables" id="variables" hidden>
			${TemplateExamples.groups(kind).map(([label, fields, loop]) => `
				<div class="b-template__group">
					<strong>${label}</strong>
					${loop ? `<button class="b-template__token" type="button" data-loop="${loop}">{{#${loop}}} … {{/${loop}}}</button>` : ""}
					${Object.entries(fields).map(([key, title]) => `
						<button class="b-template__token" type="button" data-token="${key}">
							<code>{{${key}}}</code> ${title}
						</button>`).join("")}
				</div>`).join("")}
			${kind === "finale" ? "" : `<div class="b-muted">CSS: var(--accent), var(--text), var(--background), var(--size), ${kind === "summary" ? "var(--width)" : "var(--radius), var(--border)"}</div>`}
		</div>`;
	}
	// Use the existing two-mode control and keep hidden code editable on the next visit.
	function markup(kind, input) {
		if (kind === "summary") {
			const id = query().sessionId || "all";
			if (period !== id) {
				period = id;
				examples = false;
				summaryPage = 0;
				resetSummary();
			}
		}
		const s = StatsTemplates.settings(input), custom = s.mode === "custom";
		const code = !s.html && !s.css && !custom ? TemplateExamples[kind] : s;
		return `<div class="b-template" data-kind="${kind}">
			<div class="b-finale-editor__modes" role="group" aria-label="Шаблон оформления">
				<button class="b-finale-editor__mode" type="button" data-design="template" aria-pressed="${!custom}">Готовый шаблон</button>
				<button class="b-finale-editor__mode" type="button" data-design="custom" aria-pressed="${custom}">Свой HTML/CSS</button>
			</div>
			<input name="design" type="hidden" value="${s.mode}" aria-label="Шаблон оформления">
			<div data-design-editor ${custom || kind === "summary" ? "" : "hidden"}>
				<div data-code-only ${custom ? "" : "hidden"}>
					${help(kind)}
				</div>
				<div class="b-template__error" role="alert" hidden></div>
				<div class="b-template__layout b-template__layout--${kind}">
					<div>
						<div class="b-template__caption" tabindex="-1">
							<span>${kind === "summary" ? "Предпросмотр · 1920 × 1080" : "Предпросмотр топа"}</span>
							${kind === "summary" ? `
								<div class="b-template__switch" role="group" aria-label="Данные предпросмотра">
									<button class="b-finale-editor__mode" type="button" data-preview-data="period" aria-pressed="${!examples}">Эфир</button>
									<button class="b-finale-editor__mode" type="button" data-preview-data="sample" aria-pressed="${examples}">Пример</button>
								</div>
								<button class="b-icon" type="button" data-page="-1" aria-label="Предыдущая страница" title="Предыдущая страница">${icon("chevron-left")}</button>
								<span data-page-number></span>
								<button class="b-icon" type="button" data-page="1" aria-label="Следующая страница" title="Следующая страница">${icon("chevron-right")}</button>` : ""}
						</div>
						<div class="b-template__preview">
							<div class="b-template__scene"></div>
						</div>
					</div>
					<div class="b-template__fields" data-code-only ${custom ? "" : "hidden"}>
						${["html", "css"].map(key => `
							<label class="b-field">${key.toUpperCase()}
								<textarea
									class="b-input b-input--area b-finale-editor__code"
									name="${key}"
									rows="11"
									maxlength="${StatsTemplates.LIMIT}"
									spellcheck="false"
								>${esc(code[key])}</textarea>
							</label>`).join("")}
					</div>
				</div>
			</div>
		</div>`;
	}
	// Insert at the last caret in HTML. Selection is kept inside an inserted loop.
	function bindHelp(form, kind) {
		const { html, css } = form.elements;
		form.querySelector("[data-copy-prompt]").onclick = async () => {
			try {
				await navigator.clipboard.writeText(TemplateExamples.prompt(kind, form));
				notify("Промпт для своего оформления скопирован");
			} catch { notify("Не удалось скопировать промпт. Откройте окно приложения и повторите.", true); }
		};
		form.querySelector("[data-example]").onclick = async () => {
			const example = TemplateExamples[kind];
			if ((html.value || css.value) && (html.value !== example.html || css.value !== example.css) &&
				!await confirmDialog("Вставить пример?", "Пример заменит HTML и CSS в редакторе. Сохранённый вариант изменится только после сохранения.", "Вставить")) return;
			html.value = example.html;
			css.value = example.css;
			html.dispatchEvent(new Event("input", { bubbles: true }));
			html.focus();
		};
		const variables = form.querySelector("#variables");
		form.querySelector("[data-variables]").onclick = e => {
			variables.hidden = !variables.hidden;
			e.currentTarget.setAttribute("aria-expanded", String(!variables.hidden));
		};
		variables.onclick = e => {
			const button = e.target.closest("[data-token],[data-loop]");
			if (!button) return;
			const { token, loop } = button.dataset;
			const start = html.selectionStart, end = html.selectionEnd;
			const prefix = loop ? `{{#${loop}}}\n` : "";
			const text = loop ? prefix + html.value.slice(start, end) + `\n{{/${loop}}}` : "{{" + token + "}}";
			if (html.value.length + text.length - end > html.maxLength) return notify("Не хватает места в поле HTML", true);
			html.focus();
			html.setRangeText(text, start, end, "end");
			if (loop) html.setSelectionRange(start + prefix.length, end + prefix.length);
			html.dispatchEvent(new Event("input", { bubbles: true }));
		};
	}
	// Avoid storing the untouched example in every tracker in built-in mode.
	function read(form) {
		const { design, html, css } = form.elements;
		const sample = TemplateExamples[form.querySelector(".b-template").dataset.kind];
		if (design.value !== "custom" && html.value === sample.html && css.value === sample.css) return StatsTemplates.settings();
		return { mode: design.value, html: html.value, css: css.value };
	}
	// Apply draft checkboxes and ordering locally, without saving or changing the live show.
	function previewPages(snapshot) {
		const cards = [...document.querySelectorAll("#block-order [data-block-key]")].filter(row => row.querySelector("[name=block]").checked);
		if (snapshot) {
			const available = new Map();
			for (const card of Array.isArray(snapshot.cards) ? snapshot.cards : []) {
				if (!card?.key || !Array.isArray(card.rows)) continue;
				available.set(card.key, { ...card, rows: card.rows.filter(row => row?.name != null) });
			}
			return cards.map(row => available.get(row.dataset.blockKey)).filter(Boolean);
		}
		const data = cards.map(row => {
			const key = row.dataset.blockKey, block = state.settings.commandBlocks.find(b => "command:" + b.trigger === key);
			const rows = Array.from({ length: block?.limit ?? (key === "summary" ? 3 : 5) }, (_, i) => ({
				name: key === "summary" ? ["Сообщений", "Участников", "Новых фолловеров"][i] :
					key === "words" ? ["победа", "музыка", "команда", "финал", "танцы"][i] : "Зритель " + (i + 1),
				value: key === "followers" ? "" : (150 - 14 * i) + (key === "presence" ? " мин" : ""),
			}));
			return { key, title: block?.title || blockNames[key], rows };
		});
		return data;
	}
	// The preview is a separate local frame, not a connected browser source.
	function bind(form, kind) {
		const root = form.querySelector(".b-template"), panel = root.querySelector("[data-design-editor]");
		const error = root.querySelector(".b-template__error"), box = root.querySelector(".b-template__preview");
		const scene = root.querySelector(".b-template__scene");
		const { design, html } = form.elements;
		let timer, snapshot, notice = "Выберите один эфир для предпросмотра";
		bindHelp(form, kind);
		// Keep the editable canvas local, including the built-in theme and its empty states.
		function drawSummary() {
			const cards = examples || snapshot ? previewPages(examples ? null : snapshot) : [];
			const pages = Math.ceil(cards.length / 3);
			if (examples || snapshot) summaryPage = Math.max(0, Math.min(summaryPage, pages - 1));
			root.querySelector("[data-page-number]").textContent = (pages ? summaryPage + 1 : 0) + " / " + pages;
			root.querySelector('[data-page="-1"]').disabled = summaryPage === 0 || !pages;
			root.querySelector('[data-page="1"]').disabled = summaryPage + 1 >= pages;
			if (!cards.length) {
				const empty = document.createElement("div");
				empty.className = "b-template__empty";
				empty.textContent = !examples && !snapshot ? notice :
					document.querySelector('#block-order [name="block"]:checked') ? "За этот эфир нет данных для выбранных блоков" : "Нет выбранных блоков";
				scene.style.background = "";
				scene.replaceChildren(empty);
				return;
			}
			const style = { ...Object.fromEntries(new FormData(form)), summaryTemplate: read(form) };
			for (const key of ["opacity", "dimOpacity", "fontSize", "summaryWidth"]) {
				const input = form.elements[key];
				style[key] = input.value && input.validity.valid ? input.valueAsNumber : state.settings[key];
			}
			const items = cards.slice(summaryPage * 3, summaryPage * 3 + 3);
			const title = examples ? "Итоги эфира" : snapshot.title;
			scene.style.background = "rgb(0 0 0 / " + style.dimOpacity + "%)";
			if (design.value === "custom") {
				StatsTemplates.summary(scene, style, title, items, summaryPage + 1, pages);
				return;
			}
			let board = scene.querySelector(".board");
			if (!board) {
				board = document.createElement("div");
				board.className = "board arcade-frame board--preview";
				board.innerHTML = `
					<div class="board__eyebrow">STATS DESK</div>
					<div class="board__heading"></div>
					<div class="board__cards"></div>
					<div class="board__page"></div>`;
				scene.replaceChildren(board);
			}
			StatsSummary.render(board, style, title, items, summaryPage + 1, pages);
		}
		// Match the actual source's dimensions, dimmer and rendering functions.
		function draw() {
			if (panel.hidden || !form.isConnected || !box.clientWidth || !html.validity.valid) return;
			let width = 1920, height = 1080;
			if (kind === "summary") {
				drawSummary();
			} else {
				const board = document.getElementById("streak-board"), frame = board.querySelector("iframe");
				if (!frame) return;
				width = board.offsetWidth;
				height = board.offsetHeight;
				if (scene.firstElementChild?.srcdoc !== frame.srcdoc) scene.replaceChildren(frame.cloneNode());
			}
			const scale = kind === "summary" ? box.clientWidth / width : Math.min(box.clientWidth / width, 490 / height);
			box.style.height = Math.ceil(height * scale) + "px";
			scene.style.width = width + "px";
			scene.style.height = height + "px";
			scene.style.transform = `translateX(-50%) scale(${scale})`;
		}
		// Validate on input before a fast click on Save; only painting is delayed.
		function update(e) {
			const custom = design.value === "custom";
			panel.hidden = kind !== "summary" && !custom;
			for (const el of root.querySelectorAll("[data-code-only]")) el.hidden = !custom;
			for (const button of root.querySelectorAll("[data-design]")) button.setAttribute("aria-pressed", String(button.dataset.design === design.value));
			const message = StatsTemplates.problem(read(form), kind);
			html.setCustomValidity(message);
			error.textContent = message;
			error.hidden = !message;
			clearTimeout(timer);
			if (!message && kind === "summary") timer = setTimeout(draw, e?.target?.tagName === "TEXTAREA" ? 170 : 0);
		}
		for (const button of root.querySelectorAll("[data-design]")) button.onclick = () => {
			design.value = button.dataset.design;
			design.dispatchEvent(new Event("input", { bubbles: true }));
		};
		for (const button of root.querySelectorAll("[data-page]")) button.onclick = () => {
			summaryPage += Number(button.dataset.page);
			draw();
		};
		form.addEventListener("input", update);
		observer?.disconnect();
		observer = new ResizeObserver(draw);
		observer.observe(box);
		if (kind === "summary") {
			if (period !== "all") {
				notice = "";
				streamSummary().then(result => {
					if (!form.isConnected) return;
					snapshot = result;
					notice = "Эфир недоступен";
					const issues = document.getElementById("summary-issues");
					issues.innerHTML = CommandEditor.warnings(result?.issues, esc);
					issues.hidden = !issues.textContent;
					if (!examples) draw();
				}, () => {
					notice = "Не удалось получить итоги эфира";
					if (!examples) draw();
				});
			}
			for (const button of root.querySelectorAll("[data-preview-data]")) button.onclick = () => {
				examples = button.dataset.previewData === "sample";
				for (const option of root.querySelectorAll("[data-preview-data]")) option.setAttribute("aria-pressed", String(option === button));
				summaryPage = 0;
				draw();
			};
			document.getElementById("preview-summary").onclick = () => {
				const caption = root.querySelector(".b-template__caption");
				caption.scrollIntoView({ block: "start" });
				caption.focus({ preventScroll: true });
			};
			const order = document.getElementById("block-order");
			order.addEventListener("change", update);
			order.addEventListener("orderchange", update);
		}
		update();
		return draw;
	}
	// Stop observing the previous tab before the next editor is mounted.
	function disconnect() { observer?.disconnect(); }
	return { markup, help, bind, bindHelp, read, disconnect, resetSummary };
})();
