const CommandEditor = (() => {
	let selected;
	const find = (rules) => rules.find(c => c.trigger === selected);
	const option = (key, name, active) => `<option value="${key}" ${active === key ? "selected" : ""}>${name}</option>`;

	// Report incomplete results privately, never on stream.
	function warnings(issues, esc) {
		if (!issues?.length) return "";
		return `<div class="b-command__warning" role="status">
			<strong>Не все результаты попали в топ</strong>
			${issues.map(line => `<div>${esc(line)}</div>`).join("")}
		</div>`;
	}

	// Each command owns its presentation; the streak editor only supplies shared controls.
	function markup(state, { esc, icon }) {
		const rules = state.settings.commands;
		if (selected !== "" && !find(rules)) selected = rules[0]?.trigger || "";
		const saved = find(rules);
		const rule = saved || { trigger: "", metric: "count", bots: "streamelements, nightbot, moobot, streamlabs, fossabot, wizebot", board: { ...StatsStreaks.settings(), title: "", command: "" } };
		return `
			<div class="b-toolbar b-toolbar--sticky">
				<select class="b-input b-input--select" id="tracked" aria-label="Отслеживание">
					${rules.map(c => option(c.trigger, c.trigger, selected)).join("")}
					${!saved ? option("", "Новая команда", "") : ""}
				</select>
				<button class="b-button" id="new-command" ${!saved ? "disabled" : ""}>${icon("plus")}Добавить</button>
				${saved ? `<button class="b-icon b-icon--danger" id="delete-command" title="Удалить отслеживание" aria-label="Удалить отслеживание">${icon("trash-2")}</button>` : ""}
				<button class="b-button b-button--primary" form="command-form" type="submit">${icon("save")}Сохранить</button>
				<button class="b-button" id="show-command">${icon("play")}Показать топ-10</button>
				<button class="b-button" id="hide-command">${icon("square")}Скрыть</button>
				<span id="command-status" hidden></span>
			</div>
			<div id="command-issues" hidden></div>
			<form id="command-form">
				<section class="b-section">
					<h2 class="b-heading">Что считать · текущий эфир</h2>
					<div class="b-form-grid">
						<label class="b-field">Команда зрителя
							<input class="b-input" name="trigger" value="${esc(rule.trigger)}" placeholder="!кусь" maxlength="31" required ${saved ? "readonly" : ""}>
						</label>
						<label class="b-field">Рейтинг
							<select class="b-input b-input--select" name="metric">
								${option("count", "По числу вызовов", rule.metric)}
								${option("percent", "По проценту в ответе", rule.metric)}
								${option("number", "По числу без %", rule.metric)}
							</select>
						</label>
						<label class="b-field" data-numeric>Сортировка
							<select class="b-input b-input--select" name="direction">
								${option("desc", "Чем больше, тем лучше", rule.ascending ? "asc" : "desc")}
								${option("asc", "Чем меньше, тем лучше", rule.ascending ? "asc" : "desc")}
							</select>
						</label>
						<label class="b-field" data-numeric>Фильтр по фразе в ответе · необязательно
							<input class="b-input" name="hint" placeholder="Например, хорни" value="${esc(rule.hint)}" maxlength="80">
						</label>
						<label class="b-field b-command__bots" data-numeric>Боты через запятую · владелец учитывается всегда
							<input class="b-input" name="bots" placeholder="Логины Twitch" value="${esc(rule.bots)}" maxlength="500">
						</label>
					</div>
					<div class="b-notice" data-numeric>Только первый вызов за эфир. Ждём ответ на сообщение или текст с ником и результатом до 20 секунд.</div>
				</section>
				${StreaksEditor.controls(rule.board, esc, true)}
				<div class="b-form-actions">
					<button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button>
				</div>
			</form>`;
	}

	// Keep preview data separate from results sent to OBS.
	function bind(state, { call, refresh, render, notify, drafts, esc, confirmUnsaved, confirmDialog }) {
		const form = document.getElementById("command-form");
		if (!form) return;
		const el = form.elements, rules = state.settings.commands, saved = find(rules);
		const picker = document.getElementById("tracked");
		const trigger = () => el.trigger.value.trim().toLowerCase();
		const info = () => ({ trigger: trigger() || "!", metric: el.metric.value });
		let rows = [];
		const matches = () => saved && rows.length && saved.metric === el.metric.value &&
			(saved.metric === "count" || saved.ascending === (el.direction.value === "asc"));
		// Preview numeric scores outside the percentage range as well.
		const examples = () => {
			const metric = el.metric.value;
			const values = metric === "number" ? [1250, 423, 117, 80, 42, 17, 6, 0, -5, -120] :
				Array.from({ length: 10 }, (_, i) => metric === "count" ? 31 - i * 3 : 98 - i * 7);
			if (metric !== "count" && el.direction.value === "asc") values.reverse();
			return values.map((value, i) => ({
				name: "Зритель " + (i + 1),
				value: value.toLocaleString("ru") + (metric === "percent" ? "%" : ""),
			}));
		};
		const preview = StreaksEditor.previewBoard(form, () => matches() ? rows : examples(), info);
		const update = () => {
			form.querySelectorAll("[data-numeric]").forEach(field => field.hidden = el.metric.value === "count");
			document.getElementById("preview-note").textContent = matches() ? "Результаты зрителей" : "Пример для настройки · не попадает в OBS";
			preview.render();
		};
		update();
		const status = document.getElementById("command-status");
		const issues = document.getElementById("command-issues");
		let version, visible, lastWarning;
		// Status changes must not reload the selected command or its template.
		const sync = next => {
			if (visible !== next.source.commandVisible) {
				visible = next.source.commandVisible;
				status.hidden = !visible;
				status.classList.toggle("b-tag", !!visible);
				status.textContent = visible ? "В OBS: " + visible : "";
			}
			const warning = warnings(next.commandIssues, esc);
			if (warning !== lastWarning) {
				lastWarning = warning;
				issues.innerHTML = warning;
				issues.hidden = !warning;
			}
			if (!saved || version === next.commandVersion) return;
			version = next.commandVersion;
			call("commandRows", saved.trigger).then(data => {
				if (!form.isConnected || next.commandVersion !== version || JSON.stringify(rows) === JSON.stringify(data)) return;
				rows = data;
				update();
			}).catch(err => {
				if (!form.isConnected || next.commandVersion !== version) return;
				version = undefined;
				notify(err.message, true);
			});
		};
		sync(state);
		form.addEventListener("change", update);
		if (!saved) {
			let title = "", command = "";
			el.trigger.oninput = () => {
				const input = trigger();
				if (el.title.value === title) el.title.value = title = input ? "Топ-10 · " + input : "";
				if (el.command.value === command) el.command.value = command = input ? "!топ" + input.replace(/^!/, "").slice(0, 27) : "";
			};
		}
		const choose = async next => {
			if (!await confirmUnsaved()) { picker.value = selected; return; }
			selected = next;
			render();
			if (!next) document.getElementById("command-form").elements.trigger.focus();
		};
		picker.onchange = () => choose(picker.value);
		document.getElementById("new-command").onclick = () => choose("");
		const save = async show => {
			if (!form.reportValidity()) return;
			const snapshot = drafts.snapshot();
			const rule = {
				...info(), ascending: el.direction.value === "asc", bots: el.bots.value, hint: el.hint.value,
				board: { ...preview.read(), command: el.command.value },
			};
			try {
				state.settings = await call("settings", { commands: saved ? rules.map(c => c === saved ? rule : c) : [...rules, rule] });
				selected = rule.trigger;
				drafts.accept(snapshot);
				notify("Отслеживание сохранено");
				if (show) notify(await call("showCommand", selected) ? "Топ отправлен в OBS" : "За этот период ещё нет результатов");
				await refresh(true);
			} catch (err) { notify(err.message, true); }
		};
		form.onsubmit = e => { e.preventDefault(); void save(false); };
		document.getElementById("show-command").onclick = () => save(true);
		document.getElementById("hide-command").onclick = async () => {
			try { await call("hideCommand"); await refresh(); } catch (err) { notify(err.message, true); }
		};
		if (saved) document.getElementById("delete-command").onclick = async () => {
			if (!await confirmDialog("Удалить " + selected + "?", "Настройки топа и его блок в итогах будут удалены. Собранные счётчики сохранятся.", "Удалить")) return;
			try {
				state.settings = await call("settings", {
					commands: rules.filter(c => c !== saved),
					commandBlocks: state.settings.commandBlocks.filter(c => c.trigger !== selected),
				});
				if (visible === selected) await call("hideCommand");
				drafts.clear();
				selected = undefined;
				await refresh(true);
			} catch (err) { notify(err.message, true); }
		};
		return sync;
	}

	// A manual entry can use counts collected earlier in this stream, without a chat display command.
	function bindSummary(state, { call, esc, icons, confirmDialog, notify, refresh }) {
		const add = document.getElementById("add-command-block");
		if (!add) return;
		const s = state.settings;
		const edit = async item => {
			const rules = s.commands.filter(c => !s.commandBlocks.some(b => b.trigger === c.trigger));
			const dialog = confirmDialog(item ? "Настройки блока" : "Добавить команду в итоги", `
				${item ? "" : `<label class="b-field">Отслеживание
					<select class="b-input b-input--select" id="block-tracker">
						${rules.map(c => option(c.trigger, c.trigger, rules[0]?.trigger)).join("")}
						${option("", "Ввести вручную · число вызовов", rules.length ? null : "")}
					</select>
				</label>`}
				<label class="b-field" id="manual-label">Команда
					<input class="b-input" id="block-trigger" placeholder="!обнять" maxlength="31" value="${esc(item?.trigger)}" ${item ? "readonly" : ""}>
				</label>
				<label class="b-field">Заголовок блока
					<input class="b-input" id="block-title" maxlength="60" value="${esc(item?.title)}">
				</label>
				<label class="b-field">Мест в топе
					<input class="b-input" id="block-limit" type="number" min="1" max="10" value="${item?.limit ?? 5}" required>
				</label>`, item ? "Сохранить блок" : "Добавить блок");
			icons();
			const picker = document.getElementById("block-tracker");
			const input = document.getElementById("block-trigger"), title = document.getElementById("block-title");
			const limit = document.getElementById("block-limit");
			if (picker) {
				picker.onchange = () => {
					input.required = !picker.value;
					document.getElementById("manual-label").hidden = !!picker.value;
					title.value = rules.find(c => c.trigger === picker.value)?.board.title || "";
				};
				picker.onchange();
			}
			if (!await dialog) return;
			const trigger = picker?.value || input.value.trim().toLowerCase();
			const block = { trigger, title: title.value.trim() || trigger, limit: Number(limit.value) };
			try {
				state.settings = await call("settings", {
					commandBlocks: item ? s.commandBlocks.map(b => b === item ? block : b) : [...s.commandBlocks, block],
				});
				await refresh(true);
				notify("Блок сохранён");
			} catch (err) { notify(err.message, true); }
		};
		add.onclick = () => edit();
		for (const button of document.querySelectorAll("[data-edit-command]")) {
			button.onclick = () => edit(s.commandBlocks.find(b => b.trigger === button.dataset.editCommand));
		}
		for (const button of document.querySelectorAll("[data-drop-command]")) {
			button.onclick = async () => {
				const trigger = button.dataset.dropCommand;
				if (!await confirmDialog("Убрать " + trigger + " из итогов?", "Счётчики и настройки команды сохранятся.", "Убрать")) return;
				try {
					state.settings = await call("settings", { commandBlocks: s.commandBlocks.filter(b => b.trigger !== trigger) });
					await refresh(true);
				} catch (err) { notify(err.message, true); }
			};
		}
	}
	return { markup, bind, warnings, bindSummary };
})();
