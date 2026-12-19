const FinaleEditor = (() => {
	let observer, previewTimer;
	// Keep both designs so switching modes never discards imported code or edited text.
	function markup(state, { esc, icon }) {
		const s = StatsFinale.settings(state.settings.finale);
		return `
			<form id="finale-form" class="b-finale-editor">
				<div class="b-toolbar b-toolbar--sticky">
					<button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button>
					<button class="b-button" id="finale-show" type="button">${icon("play")}Показать в OBS</button>
					<button class="b-button" id="finale-hide" type="button">${icon("square")}Скрыть</button>
				</div>
				<section class="b-section">
					<h2 class="b-heading">Экран «Спасибо»</h2>
					<label class="b-check">
						<input class="b-check__input" type="checkbox" name="enabled" ${s.enabled ? "checked" : ""}>Показывать после итогов
					</label>
					<div class="b-finale-editor__modes" role="group" aria-label="Шаблон экрана">
						<button class="b-finale-editor__mode" type="button" data-finale-mode="template" aria-pressed="${s.mode === "template"}">Готовый шаблон</button>
						<button class="b-finale-editor__mode" type="button" data-finale-mode="custom" aria-pressed="${s.mode === "custom"}">Свой HTML/CSS</button>
					</div>
					<input type="hidden" name="mode" value="${s.mode}">
				</section>
				<section class="b-section">
					<h2 class="b-heading">Предпросмотр · 1920 × 1080</h2>
					<div class="b-finale-editor__preview" id="finale-preview">
						<div class="b-finale-editor__scene" id="finale-scene">
							<div class="b-finale-editor__shade" id="finale-shade"></div>
							<section id="finale-preview-panel"></section>
						</div>
					</div>
				</section>
				<section class="b-section" id="finale-template-fields" ${s.mode !== "template" ? "hidden" : ""}>
					<div class="b-toolbar">
						<h2 class="b-heading">Блоки шаблона</h2>
						<button class="b-icon" id="finale-reset" type="button" title="Вернуть исходные тексты" aria-label="Вернуть исходные тексты">${icon("rotate-ccw")}</button>
					</div>
					<label class="b-check b-finale-editor__decoration">
						<input class="b-check__input" name="decoration" type="checkbox" ${s.decoration ? "checked" : ""}>Неоновый декор и анимация стикеров
					</label>
					<ul class="b-finale-editor__blocks">
						${StatsFinale.BLOCKS.map(({ key, label, max }) => `
							<li class="b-finale-editor__block">
								<label class="b-check">
									<input class="b-check__input" type="checkbox" name="${key}Enabled" ${s.blocks[key].enabled ? "checked" : ""}>${label}
								</label>
								<textarea class="b-input b-finale-editor__text" name="${key}Text" rows="${key === "title" ? 2 : 1}" maxlength="${max}" aria-label="${label}: текст">${esc(s.blocks[key].text)}</textarea>
							</li>`).join("\n")}
					</ul>
				</section>
				<section class="b-section" id="finale-custom-fields" ${s.mode !== "custom" ? "hidden" : ""}>
					<h2 class="b-heading">Свой HTML/CSS · без JavaScript</h2>
					${TemplateEditor.help("finale")}
					<div class="b-toolbar">
						<button class="b-button" type="button" data-finale-import="html">${icon("upload")}Загрузить HTML</button>
						<button class="b-button" type="button" data-finale-import="css">${icon("upload")}Загрузить CSS</button>
					</div>
					<input id="finale-import-html" type="file" accept=".html,.htm,text/html" hidden>
					<input id="finale-import-css" type="file" accept=".css,text/css" hidden>
					<div class="b-finale-editor__code-fields">
						<label class="b-field">HTML<textarea class="b-input b-input--area b-finale-editor__code" name="html" rows="14" maxlength="${StatsFinale.LIMIT}" spellcheck="false">${esc(s.html)}</textarea></label>
						<label class="b-field">CSS<textarea class="b-input b-input--area b-finale-editor__code" name="css" rows="14" maxlength="${StatsFinale.LIMIT}" spellcheck="false">${esc(s.css)}</textarea></label>
					</div>
				</section>
				<div class="b-form-actions">
					<button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button>
				</div>
			</form>`;
	}
	// Preview never publishes drafts or counts as an OBS connection.
	function bind(state, { call, refresh, notify, drafts, confirmDialog }) {
		observer?.disconnect();
		clearTimeout(previewTimer);
		const form = document.getElementById("finale-form");
		if (!form) return;
		TemplateEditor.bindHelp(form, "finale");
		const field = name => form.elements.namedItem(name),
			preview = document.getElementById("finale-preview"), scene = document.getElementById("finale-scene"),
			panel = document.getElementById("finale-preview-panel"), shade = document.getElementById("finale-shade");
		let busy = false;
		const read = () => StatsFinale.settings({
			enabled: field("enabled").checked, mode: field("mode").value, decoration: field("decoration").checked,
			html: field("html").value, css: field("css").value,
			blocks: Object.fromEntries(StatsFinale.BLOCKS.map(({ key }) => [key, { enabled: field(key + "Enabled").checked, text: field(key + "Text").value }])),
		});
		const draw = () => {
			if (!form.isConnected) return;
			shade.hidden = !StatsFinale.render(panel, read());
			document.getElementById("finale-show").disabled = shade.hidden;
			shade.style.opacity = state.settings.dimOpacity / 100;
		};
		const mode = () => {
			const custom = field("mode").value === "custom";
			document.getElementById("finale-template-fields").hidden = custom;
			document.getElementById("finale-custom-fields").hidden = !custom;
			form.querySelectorAll("[data-finale-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.finaleMode === field("mode").value)));
		};
		observer = new ResizeObserver(() => { scene.style.transform = `scale(${preview.clientWidth / 1920})`; });
		observer.observe(preview);
		mode();
		draw();
		form.oninput = () => {
			field("html").setCustomValidity("");
			clearTimeout(previewTimer);
			previewTimer = setTimeout(draw, 180);
		};
		form.querySelectorAll("[data-finale-mode]").forEach(button => {
			button.onclick = () => { field("mode").value = button.dataset.finaleMode; field("html").setCustomValidity(""); mode(); draw(); };
		});
		for (const key of ["html", "css"]) {
			const input = document.getElementById("finale-import-" + key);
			form.querySelector(`[data-finale-import="${key}"]`).onclick = () => input.click();
			input.onchange = async () => {
				try {
					const file = input.files[0];
					if (!file) return;
					if (file.size > StatsFinale.LIMIT * 4) throw Error("Файл слишком большой: до 200 000 символов.");
					const text = await file.text();
					if (text.length > StatsFinale.LIMIT) throw Error("Файл слишком большой: до 200 000 символов.");
					if (!form.isConnected) return;
					field(key).value = text;
					field("html").setCustomValidity("");
					draw();
				} catch (error) { notify(error.message, true); }
				finally { input.value = ""; }
			};
		}
		document.getElementById("finale-reset").onclick = async () => {
			if (!await confirmDialog("Вернуть исходный шаблон?", "Тексты и блоки готового шаблона будут сброшены. Свой HTML/CSS сохранится.", "Вернуть")) return;
			const defaults = StatsFinale.settings();
			for (const { key } of StatsFinale.BLOCKS) { field(key + "Enabled").checked = true; field(key + "Text").value = defaults.blocks[key].text; }
			field("decoration").checked = true;
			draw();
		};
		const save = async show => {
			if (busy) return;
			const value = read();
			field("html").setCustomValidity(value.enabled && value.mode === "custom" && !value.html.trim() ? "Добавьте HTML или выберите готовый шаблон." : "");
			if (!form.reportValidity()) return;
			busy = true; form.inert = true;
			const submitted = drafts.snapshot();
			try {
				state.settings = await call("settings", { finale: value });
				drafts.accept(submitted);
				if (show) await call("showFinale");
				notify(show ? "Экран Спасибо показан в OBS" : "Экран Спасибо сохранён");
				await refresh(true);
			} catch (error) { notify(error.message, true); }
			finally { busy = false; form.inert = false; }
		};
		form.onsubmit = e => { e.preventDefault(); void save(false); };
		document.getElementById("finale-show").onclick = () => void save(true);
		document.getElementById("finale-hide").onclick = async () => {
			try { await call("hideOverlay"); notify("Оверлей скрыт"); }
			catch (error) { notify(error.message, true); }
		};
	}
	return { markup, bind };
})();
