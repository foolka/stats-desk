const StreaksEditor = (() => {
	let observer;
	// Both types of timed top ten use the same positioning and style controls.
	function controls(s, esc, hasRows, custom = false) {
		const number = (key, label, min, max) => `
			<label class="b-field">${label}
				<input class="b-input" name="${key}" type="number" min="${min}" max="${max}" value="${s[key]}" required>
			</label>`;
		const color = (key, label) => `
			<label class="b-field">${label}
				<input class="b-input b-input--color" name="${key}" type="color" value="${s[key]}">
			</label>`;
		return `
				<section class="b-section">
					<h2 class="b-heading">${custom ? "Показ топа в OBS" : "Команда для всех зрителей"}</h2>
					<div class="b-form-grid">
						<label class="b-field">${custom ? "Команда показа" : "Команда"}<input class="b-input" name="command" value="${esc(s.command)}" maxlength="31" required></label>
						<label class="b-check"><input class="b-check__input" name="enabled" type="checkbox" ${s.enabled ? "checked" : ""}>Разрешить вызов из чата</label>
						${number("duration", "Длительность показа, сек.", 5, 300)}
						${number("cooldown", "Общий откат команды, сек. · 0 без отката", 0, 3600)}
					</div>
				</section>
				<section class="b-section">
					<h2 class="b-heading">Расположение · 1920 × 1080</h2>
					<div class="b-streak-preview" id="streak-preview">
						<div class="b-streak-preview__scene" id="streak-scene">
							<div class="streak-board b-streak-preview__board" id="streak-board" tabindex="0" role="group" aria-label="Положение топа" title="Переместить топ"></div>
						</div>
					</div>
					<div class="b-muted b-spaced" id="preview-note">${hasRows ? "Предпросмотр последних полученных данных" : "Предпросмотр: пример без записи в базу"}</div>
					<div class="b-form-grid">
						${number("scale", "Масштаб всего окна, %", 25, 200)}
						${number("x", "Позиция X", 0, 1920)}
						${number("y", "Позиция Y", 0, 1080)}
						${number("width", "Ширина", 360, 1000)}
						${number("fontSize", "Размер текста", 20, 40)}
					</div>
				</section>
				<section class="b-section">
					<h2 class="b-heading">${custom ? "Оформление топа" : "Оформление стриков"}</h2>
					<div class="b-form-grid">
						<label class="b-field">Заголовок<input class="b-input" name="title" value="${esc(s.title)}" maxlength="60" required></label>
						<label class="b-check"><input class="b-check__input" type="checkbox" name="avatars" ${s.avatars ? "checked" : ""}>Аватарки</label>
						${color("accent", "Акцент и обводка")}
						${color("color", "Текст")}
						${color("background", "Фон")}
						${number("opacity", "Плотность фона, %", 0, 100)}
						${number("border", "Толщина обводки", 0, 8)}
						${number("radius", "Скругление", 0, 40)}
					</div>
					${TemplateEditor.markup("board", s.template)}
				</section>`;
	}
	// Keep the preview disconnected from OBS and the collection database.
	function markup(state, { esc, icon, statsTable, person, date, count }) {
		const s = state.settings.streaks;
		return `
			<div class="b-toolbar b-toolbar--sticky">
				<button class="b-button b-button--primary" type="submit" form="streaks-form">${icon("save")}Сохранить</button>
				<button class="b-button" id="show-streaks">${icon("play")}Показать топ-10</button>
				<button class="b-button" id="hide-streaks">${icon("square")}Скрыть стрики</button>
				<span class="b-tag">${state.source.streakVisible ? "Показ включён" : "Скрыт"}</span>
			</div>
			<div class="b-notice">Серии посещений, которыми зрители поделились в Twitch. Неизвестные изменения между сообщениями не учитываются.</div>
			<form id="streaks-form">
				${controls(s, esc, state.streaks.length)}
				<div class="b-form-actions"><button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button></div>
			</form>
			<section class="b-section">
				<h2 class="b-heading">Последние полученные стрики · ${state.streaks.length}</h2>
				${statsTable(
					"streaks", { name: "Зритель", streak: "Эфиров подряд", best: "Лучший известный", observed: "Получено" },
					state.streaks, (u) => [person(u), count(u.streak), count(u.best), date(u.observed)],
				)}
			</section>`;
	}
	// Drag and keyboard movement use original 1920x1080 coordinates, not CSS pixels.
	function previewBoard(form, rows, info) {
		const preview = document.getElementById("streak-preview"), scene = document.getElementById("streak-scene"), board = document.getElementById("streak-board");
		let drag;
		const draw = TemplateEditor.bind(form, "board");
		board.addEventListener("avatarsready", draw);
		const read = () => StatsStreaks.settings({ ...Object.fromEntries(new FormData(form)), template: TemplateEditor.read(form), enabled: form.elements.enabled.checked, avatars: form.elements.avatars.checked });
		const render = () => {
			if (!form.isConnected) return;
			StatsStreaks.render(board, rows(), read(), info?.());
			draw();
		};
		const clamp = () => {
			const s = read();
			form.elements.x.value = s.x;
			form.elements.y.value = s.y;
			form.elements.scale.value = s.scale;
		};
		const resize = () => { scene.style.transform = `scale(${preview.clientWidth / 1920})`; render(); };
		observer = new ResizeObserver(resize);
		observer.observe(preview);
		resize();
		let typing;
		form.oninput = event => {
			clearTimeout(typing);
			if (event.target.tagName === "TEXTAREA") typing = setTimeout(render, 150);
			else render();
		};
		form.onchange = () => { clamp(); render(); };
		board.onpointerdown = (e) => {
			if (e.button !== 0) return;
			const s = read();
			drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: s.x, top: s.y };
			board.setPointerCapture(e.pointerId);
			board.focus();
			e.preventDefault();
		};
		board.onpointermove = (e) => {
			if (!drag || e.pointerId !== drag.pointer) return;
			const scale = preview.clientWidth / 1920;
			form.elements.x.value = Math.round(drag.left + (e.clientX - drag.x) / scale);
			form.elements.y.value = Math.round(drag.top + (e.clientY - drag.y) / scale);
			clamp(); render();
		};
		board.onpointerup = board.onpointercancel = () => { drag = null; };
		board.onkeydown = (e) => {
			const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
			if (!delta) return;
			e.preventDefault();
			const step = e.shiftKey ? 10 : 1, s = read();
			form.elements.x.value = s.x + delta[0] * step;
			form.elements.y.value = s.y + delta[1] * step;
			clamp(); render();
		};
		return { read, render };
	}
	// Save and display the Twitch streaks independently of custom rankings.
	function bind(state, { call, refresh, notify, drafts }) {
		observer?.disconnect();
		const form = document.getElementById("streaks-form");
		if (!form) return;
		const rows = state.streaks.length ? state.streaks : Array.from({ length: 10 }, (_, i) => ({ name: "Зритель " + (i + 1), streak: 50 - i * 3 }));
		const { read } = previewBoard(form, () => rows);
		const save = async () => {
			if (!form.reportValidity()) return false;
			if (!/^![\p{L}\p{N}_-]{1,30}$/u.test(form.elements.command.value.trim())) throw Error("Команда начинается с ! и не содержит пробелов.");
			const submitted = drafts.snapshot();
			state.settings = await call("settings", { streaks: read() });
			drafts.accept(submitted);
			return true;
		};
		form.onsubmit = async (e) => {
			e.preventDefault();
			try { if (await save()) { notify("Стрики: настройки сохранены"); await refresh(true); } }
			catch (err) { notify(err.message, true); }
		};
		document.getElementById("show-streaks").onclick = async () => {
			try { if (await save()) { await call("showStreaks"); await refresh(true); } }
			catch (err) { notify(err.message, true); }
		};
		document.getElementById("hide-streaks").onclick = async () => {
			try { await call("hideStreaks"); notify("Стрики скрыты"); }
			catch (err) { notify(err.message, true); }
		};
	}
	return { markup, bind, controls, previewBoard };
})();
