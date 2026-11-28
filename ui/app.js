const $ = (id) => document.getElementById(id),
	esc = (v) =>
		String(v ?? "").replace(
			/[&<>"']/g,
			(c) =>
				({
					"&": "&amp;",
					"<": "&lt;",
					">": "&gt;",
					'"': "&quot;",
					"'": "&#39;",
				})[c],
		);
const sections = [
	["overview", "Обзор", "chart-no-axes-combined"],
	["users", "Зрители", "users"],
	["words", "Слова и смайлики", "messages-square"],
	["raids", "Рейды", "arrow-left-right"],
	["followers", "Фолловеры", "user-plus"],
	["gifts", "Подарки", "gift"],
	["roles", "Роли", "shield-check"],
	["overlay", "Оверлей OBS", "monitor"],
	["connect", "Подключение", "plug"],
	["settings", "Настройки", "settings"],
	["history", "Журнал", "history"],
];
const blockNames = {
	summary: "Общие итоги",
	messages: "Топ сообщений",
	presence: "Время в чате",
	words: "Популярные слова",
	emotes: "Топ-5 смайликов",
	raidsIn: "Входящие рейды",
	raidsOut: "Исходящие рейды",
	followers: "Новые фолловеры",
	gifts: "Подаренные подписки",
};
let state,
	tab = "overview",
	search = "",
	sort = "messages",
	roleFilter = "",
	onlineOnly = false,
	page = 0,
	pending = false,
	dirty = false,
	toastTimer,
	pinState = "";
const count = (n) => Number(n || 0).toLocaleString("ru"),
	date = (n) =>
		n
			? new Date(n).toLocaleString("ru", {
					day: "2-digit",
					month: "short",
					year: "numeric",
					hour: "2-digit",
					minute: "2-digit",
				})
			: "Неизвестно";
const duration = (n) =>
	`${Math.floor(n / 3600)} ч ${Math.floor((n % 3600) / 60)} мин`;
const icon = (name) => `<i data-lucide="${name}"></i>`;
// Only official avatar URLs are rendered; all names and event text are escaped.
function avatar(u) {
	return /^https:\/\/static-cdn\.jtvnw\.net\//i.test(u.avatar || "")
		? `<img class="b-avatar" src="${esc(u.avatar)}" alt="" loading="lazy">`
		: `<span class="b-avatar b-avatar--fallback">${esc((u.name || u.login || "?").slice(0, 2).toUpperCase())}</span>`;
}
function person(u) {
	return `<span class="b-person">${avatar(u)}<span class="b-person__text"><strong class="b-person__name">${esc(u.name || u.login)}</strong><span class="b-person__login">${esc(u.login || "")}</span></span></span>`;
}
function icons() {
	lucide.createIcons();
}
function notify(text, error = false) {
	$("toast").textContent = text;
	$("toast").classList.toggle("b-toast--error", error);
	$("toast").hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => ($("toast").hidden = true), 6000);
}
async function call(name, input) {
	const result = await desk.call(name, input);
	if (result?.ok === false) throw Error(result.error);
	return result?.ok === true ? result.value : result;
}
function query() {
	return {
		sessionId: $("session").value,
		from: $("from").value,
		to: $("to").value,
	};
}
async function action(name, input, message) {
	try {
		const value = await call(name, input);
		if (message) notify(message);
		await refresh(true);
		return value;
	} catch (e) {
		notify(e.message, true);
	}
}
function empty(text = "За выбранный период пока нет данных") {
	return `<div class="b-empty">${icon("chart-no-axes-column")}<span>${esc(text)}</span></div>`;
}
function table(head, rows) {
	return rows.length
		? `<div class="b-table-wrap"><table class="b-table"><thead class="b-table__head"><tr class="b-table__tr">${head.map((h) => `<th class="b-table__th">${h}</th>`).join("")}</tr></thead><tbody class="b-table__body">${rows.map((r) => `<tr class="b-table__tr">${r.map((c) => `<td class="b-table__td">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
		: empty();
}
function list(title, items, metric, unit = "") {
	return `<section class="b-ranking"><h2 class="b-heading">${title}</h2>${
		items.length
			? `<ol class="b-ranking__list">${items
					.slice(0, 5)
					.map(
						(u, i) =>
							`<li class="b-ranking__row"><span class="b-ranking__rank">${i + 1}</span>${person(u)}<strong class="b-ranking__value">${metric(u)}${unit}</strong></li>`,
					)
					.join("")}</ol>`
			: empty()
	}</section>`;
}
async function refresh(force = false) {
	if (pending) return;
	pending = true;
	try {
		state = await call("state", query());
		$("version").textContent =
			(state.demo ? "DEMO" : "PRIVATE") + " " + state.version;
		$("connection").textContent =
			state.twitch.status +
			" · OBS " +
			(state.source.obsClients ? "подключён" : "ожидание");
		$("channel").textContent = state.demo
			? "Демонстрация"
			: state.channel
				? "@" + state.channel.login
				: "Канал не подключён";
		$("collect").innerHTML =
			icon(state.settings.collect ? "pause" : "play") +
			`<span>${state.settings.collect ? "Приостановить сбор" : "Продолжить сбор"}</span>`;
		$("collect-note").textContent = state.demo
			? "Отдельная тестовая база"
			: state.settings.collect
				? state.report.current
					? "Идёт эфир"
					: "Ожидание эфира"
				: "Сбор приостановлен";
		const selected = $("session").value,
			options =
				'<option value="all">Всё время наблюдения</option>' +
				state.report.sessions
					.map(
						(s) =>
							`<option value="${esc(s.id)}">${esc(date(s.started) + " · " + s.title)}</option>`,
					)
					.join("");
		if ($("session").innerHTML !== options) {
			$("session").innerHTML = options;
			$("session").value = selected || "all";
		}
		$("coverage").textContent = state.demo
			? "Демонстрационные данные. Рабочий канал и OBS не изменяются."
			: `Сбор с ${date(state.report.collectedSince)}. Время в чате приблизительное, не время просмотра. Пропуски связи не засчитываются.`;
		if (
			force ||
			(!dirty &&
				!$("modal").open &&
				!["INPUT", "TEXTAREA", "SELECT"].includes(
					document.activeElement?.tagName,
				))
		)
			render();
		icons();
	} catch (e) {
		notify(e.message, true);
	} finally {
		pending = false;
	}
}
function render() {
	const r = state.report,
		s = state.settings;
	$("title").textContent = sections.find((x) => x[0] === tab)[1];
	$("filters").hidden = ["roles", "connect", "settings", "history"].includes(
		tab,
	);
	document
		.querySelectorAll("[data-tab]")
		.forEach((el) => el.classList.toggle("is-active", el.dataset.tab === tab));
	let html = "";
	if (tab === "overview") {
		const metrics = [
			["message-circle", "Сообщений", count(r.totals.messages)],
			["users", "Участников", count(r.totals.users)],
			["user-plus", "Новых фолловеров", count(r.totals.followers)],
			["gift", "Подарено подписок", count(r.totals.gifts)],
		];
		html = `<div class="b-metrics">${metrics.map(([i, l, v]) => `<div class="b-metric"><div class="b-metric__label">${icon(i)}${l}</div><strong class="b-metric__value">${v}</strong></div>`).join("")}</div><div class="b-columns">${list(
			"Самые разговорчивые",
			[...r.users].sort((a, b) => b.messages - a.messages),
			(u) => count(u.messages),
		)}${list(
			"Время в чате",
			[...r.users].sort((a, b) => b.presence - a.presence),
			(u) => duration(u.presence),
		)}</div><div class="b-highlights"><section class="b-highlight"><span class="b-muted">Слово периода</span><strong class="b-highlight__word">${esc(r.words[0]?.label || "Пока нет")}</strong><span>${r.words[0] ? count(r.words[0].count) + " упоминаний" : ""}</span></section><section class="b-highlight"><span class="b-muted">Топ смайликов</span><div class="b-emotes">${r.emotes.map((e) => `<span class="b-emotes__item">${e.image ? `<img class="b-emotes__image" src="${esc(e.image)}" alt="${esc(e.label)}">` : `<strong>${esc(e.label)}</strong>`}<small>${count(e.count)}</small></span>`).join("") || "Пока нет"}</div></section></div>`;
	} else if (tab === "users") {
		let users = r.users.filter(
			(u) =>
				(!search ||
					(u.login + " " + u.name)
						.toLowerCase()
						.includes(search.toLowerCase())) &&
				(!roleFilter || u.roles.includes(roleFilter)) &&
				(!onlineOnly || u.online),
		);
		users.sort((a, b) =>
			sort === "login"
				? a.login.localeCompare(b.login)
				: b[sort] - a[sort] || a.login.localeCompare(b.login),
		);
		page = Math.min(page, Math.max(0, Math.ceil(users.length / 100) - 1));
		html =
			`<div class="b-toolbar"><input class="b-input b-input--search" id="search" placeholder="Найти зрителя" value="${esc(search)}"><select class="b-input b-input--select" id="sort"><option value="messages">По сообщениям</option><option value="presence">По времени в чате</option><option value="gifts">По подаркам</option><option value="login">По нику</option></select><select class="b-input b-input--select" id="role-filter"><option value="">Все роли</option><option value="vip">VIP</option><option value="moderator">Модераторы</option></select><label class="b-check"><input class="b-check__input" type="checkbox" id="online-only" ${onlineOnly ? "checked" : ""}>В чате сейчас</label></div>` +
			table(
				[
					"Зритель",
					"Сообщения",
					"Время в чате",
					"Подарки",
					"Роли",
					"Последнее наблюдение",
				],
				users
					.slice(page * 100, page * 100 + 100)
					.map((u) => [
						person(u) + (u.online ? '<span class="b-tag">В чате</span>' : ""),
						count(u.messages),
						duration(u.presence),
						count(u.gifts),
						u.roles
							.map(
								(k) =>
									`<span class="b-tag">${k === "vip" ? "VIP" : "Модератор"}</span>`,
							)
							.join(""),
						date(u.last_seen),
					]),
			) +
			`<div class="b-pager"><button class="b-icon" id="prev-page" title="Предыдущая страница">${icon("chevron-left")}</button><span>${page + 1} / ${Math.max(1, Math.ceil(users.length / 100))} · ${users.length} зрителей</span><button class="b-icon" id="next-page" title="Следующая страница">${icon("chevron-right")}</button></div>`;
	} else if (tab === "words") {
		html = `<div class="b-columns"><section><h2 class="b-heading">Популярные слова</h2>${table(
			["Слово", "Упоминаний"],
			r.words.map((w) => [esc(w.label), count(w.count)]),
		)}</section><section><h2 class="b-heading">Топ-5 смайликов</h2>${table(
			["Смайлик", "Использований"],
			r.emotes.map((e) => [
				`${e.image ? `<img class="b-emotes__image" src="${esc(e.image)}" alt="">` : ""} ${esc(e.label)}`,
				count(e.count),
			]),
		)}</section></div>`;
	} else if (tab === "raids") {
		html = `<div class="b-columns"><section><h2 class="b-heading">Кто рейдил нас</h2>${table(
			["Канал", "Рейдов", "Привели зрителей"],
			r.raidsIn.map((u) => [person(u), count(u.times), count(u.viewers)]),
		)}</section><section><h2 class="b-heading">К кому рейдили мы</h2>${table(
			["Канал", "Рейдов", "Отправлено зрителей"],
			r.raidsOut.map((u) => [person(u), count(u.times), count(u.viewers)]),
		)}</section></div>`;
	} else if (tab === "followers") {
		html = table(
			["Новый фолловер", "Дата"],
			r.followers.map((u) => [person(u), date(u.at)]),
		);
	} else if (tab === "gifts") {
		html =
			list(
				"Кто подарил больше",
				[...r.users].filter((u) => u.gifts).sort((a, b) => b.gifts - a.gifts),
				(u) => count(u.gifts),
			) +
			`<h2 class="b-heading">История подарков</h2>` +
			table(
				["От кого", "Подписок", "Дата"],
				r.gifts.map((u) => [person(u), count(u.amount), date(u.at)]),
			);
	} else if (tab === "roles") {
		html =
			`<div class="b-toolbar"><button class="b-button b-button--primary" id="grant-role">${icon("user-plus")}Выдать роль</button><button class="b-button" id="sync-roles">${icon("refresh-cw")}Сверить с Twitch</button><span class="b-muted">Старые даты неизвестны, пока вы не укажете их вручную.</span></div>` +
			table(
				["Пользователь", "Роль", "Срок", "Дата выдачи", ""],
				r.roles.map((u) => [
					person(u),
					`<span class="b-tag ${u.role === "vip" ? "b-tag--pink" : ""}">${u.role === "vip" ? "VIP" : "Модератор"}</span>`,
					u.granted === null
						? "Неизвестно"
						: `${Math.max(0, Math.floor((state.now - u.granted) / 86400000))} дн.`,
					u.granted === null
						? "Неизвестно"
						: date(u.granted) +
							`<span class="b-cell-note">${u.source === "manual" ? "Указано вручную" : u.source === "app" ? "Через приложение" : "Событие Twitch"}</span>`,
					`<div class="b-actions"><button class="b-icon" data-role-days="${esc(u.user_id)}" data-role="${u.role}" title="Указать срок вручную">${icon("calendar-days")}</button><button class="b-icon b-icon--danger" data-role-remove="${esc(u.login)}" data-role="${u.role}" title="Снять роль">${icon("user-minus")}</button></div>`,
				]),
			);
	} else if (tab === "overlay") {
		html = `<div class="b-toolbar"><button class="b-button b-button--primary" id="show-overlay">${icon("play")}Показать в OBS</button><button class="b-button" id="hide-overlay">${icon("square")}Скрыть</button><span class="b-tag">${state.source.visible ? "Показ включён" : "Скрыт"}</span></div><section class="b-section"><h2 class="b-heading">Блоки статистики</h2><div class="b-checkbox-grid">${Object.entries(
			blockNames,
		)
			.map(
				([k, label]) =>
					`<label class="b-check"><input class="b-check__input" type="checkbox" name="block" value="${k}" ${s.blocks.includes(k) ? "checked" : ""}>${label}</label>`,
			)
			.join(
				"",
			)}</div></section><form id="overlay-form" class="b-section"><h2 class="b-heading">Оформление</h2><div class="b-form-grid"><label class="b-field">Акцент<input class="b-input b-input--color" type="color" name="accent" value="${s.accent}"></label><label class="b-field">Фон блока<input class="b-input b-input--color" type="color" name="background" value="${s.background}"></label><label class="b-field">Плотность фона, %<input class="b-input" type="number" name="opacity" min="0" max="100" value="${s.opacity}"></label><label class="b-field">Размер текста<input class="b-input" type="number" name="fontSize" min="20" max="48" value="${s.fontSize}"></label></div><button class="b-button" type="submit">${icon("save")}Сохранить оформление</button></form><section class="b-section"><h2 class="b-heading">Браузерный источник · 1920 × 1080</h2><div class="b-url"><input class="b-input" id="source-url" readonly value="${esc(state.source.url)}"><button class="b-icon" id="copy-url" title="Скопировать URL">${icon("copy")}</button><button class="b-icon" id="preview" title="Открыть предпросмотр">${icon("external-link")}</button></div><div class="b-muted b-spaced">${esc(state.recovery.status)}</div><div class="b-toolbar"><button class="b-button" id="obs-detect">${icon("plug")}Подключить OBS</button><label class="b-check"><input class="b-check__input" id="obs-auto" type="checkbox" ${state.recovery.enabled ? "checked" : ""}>Автозащита источника</label></div><details class="b-details"><summary class="b-details__summary">Подключение вручную</summary><form id="obs-form" class="b-form-grid"><label class="b-field">Порт<input class="b-input" type="number" name="port" min="1024" max="65535" value="4455"></label><label class="b-field">Пароль OBS WebSocket<input class="b-input" type="password" name="password" autocomplete="off"></label><button class="b-button" type="submit">Подключить</button></form></details></section>`;
	} else if (tab === "connect") {
		const a = state.auth;
		html = `<section class="b-section"><h2 class="b-heading">Twitch</h2><div class="b-account">${icon("twitch")}<strong>${esc(a.user ? "@" + a.user.login : "Вход владельцем канала")}</strong></div><div class="b-toolbar">${a.user ? '<button class="b-button" id="logout">Выйти из Twitch</button>' : '<button class="b-button b-button--primary" id="login">Войти через Twitch</button>'}</div>${a.pending ? `<div class="b-login-code">${esc(a.pending.code)}</div><button class="b-button b-button--primary" id="open-login">Открыть Twitch</button><button class="b-button" id="cancel-login">Отменить</button>` : ""}<div class="b-muted b-spaced">${esc(a.message)}</div></section><section class="b-section"><h2 class="b-heading">Источники данных</h2>${table(
			["События", "Статус"],
			Object.entries(state.twitch.subscriptions).map(([k, v]) => [
				esc(k),
				v === "ok"
					? '<span class="b-tag">Подключено</span>'
					: v === "error"
						? '<span class="b-tag b-tag--error">Нет доступа</span>'
						: "Ожидание",
			]),
		)}</section>`;
	} else if (tab === "settings") {
		html = `<form id="settings-form"><section class="b-section"><h2 class="b-heading">Фильтры статистики</h2><label class="b-field">Игнорируемые слова<textarea class="b-input b-input--area" name="stopwords" rows="6">${esc(s.stopwords)}</textarea></label><label class="b-field">Исключённые ники<input class="b-input" name="excluded" value="${esc(s.excluded)}"></label><label class="b-check"><input class="b-check__input" type="checkbox" name="hideCommands" ${s.hideCommands ? "checked" : ""}>Не учитывать команды в популярных словах</label></section><section class="b-section"><h2 class="b-heading">Приложение</h2><label class="b-check"><input class="b-check__input" type="checkbox" name="closeToTray" ${s.closeToTray ? "checked" : ""}>Крестик сворачивает в трей</label><label class="b-field">Twitch Client ID<input class="b-input" name="clientId" value="${esc(s.clientId)}" autocomplete="off"></label></section><button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button></form><section class="b-section"><h2 class="b-heading">Данные</h2><div class="b-toolbar"><button class="b-button" id="backup">${icon("archive")}Резервная копия</button><button class="b-button" id="profile">${icon("folder")}Папка данных</button><button class="b-button" id="pin">${icon("pin")}Закрепить на панели задач</button><button class="b-button" id="demo">${icon("flask-conical")}Демо</button></div><div class="b-path">${esc(state.profile)}</div><div class="b-muted" id="pin-status">${esc(pinState)}</div></section>`;
	} else if (tab === "history") {
		html = table(
			["Время", "Событие", "Подробности"],
			state.history.map((h) => [
				date(h.at),
				esc(h.code),
				esc(
					Object.entries(h.body)
						.map(([k, v]) => `${k}: ${v}`)
						.join(" · "),
				),
			]),
		);
	}
	$("content").innerHTML = html;
	bind();
	icons();
}
// App-owned dialogs preserve context and require a deliberate confirmation.
async function confirmDialog(title, body, label = "Подтвердить") {
	$("modal-title").textContent = title;
	$("modal-body").innerHTML = body;
	$("modal-ok").textContent = label;
	$("modal").returnValue = "";
	$("modal").showModal();
	return new Promise((resolve) =>
		$("modal").addEventListener(
			"close",
			() => resolve($("modal").returnValue === "confirm"),
			{ once: true },
		),
	);
}
function bind() {
	const on = (id, fn) => {
		if ($(id)) $(id).onclick = fn;
	};
	if ($("sort")) {
		$("sort").value = sort;
		$("role-filter").value = roleFilter;
		$("search").oninput = (e) => {
			search = e.target.value;
			page = 0;
			const pos = e.target.selectionStart;
			render();
			$("search").focus();
			$("search").setSelectionRange(pos, pos);
		};
		$("sort").onchange = (e) => {
			sort = e.target.value;
			render();
		};
		$("role-filter").onchange = (e) => {
			roleFilter = e.target.value;
			render();
		};
		$("online-only").onchange = (e) => {
			onlineOnly = e.target.checked;
			render();
		};
		on("prev-page", () => {
			page = Math.max(0, page - 1);
			render();
		});
		on("next-page", () => {
			page++;
			render();
		});
	}
	on("grant-role", async () => {
		if (
			await confirmDialog(
				"Выдать роль",
				`<label class="b-field">Ник<input class="b-input" id="role-login" required pattern="@?[A-Za-z0-9_]{1,25}" placeholder="@username"></label><label class="b-field">Роль<select class="b-input b-input--select" id="role-kind"><option value="vip">VIP</option><option value="moderator">Модератор</option></select></label>`,
				"Выдать",
			)
		)
			await action(
				"changeRole",
				{
					login: $("role-login").value,
					role: $("role-kind").value,
					active: true,
					confirmed: true,
				},
				"Роль выдана",
			);
	});
	on("sync-roles", () => action("refreshRoles", null, "Списки обновлены"));
	document.querySelectorAll("[data-role-remove]").forEach(
		(el) =>
			(el.onclick = async () => {
				if (
					await confirmDialog(
						"Снять роль",
						`Снять ${el.dataset.role === "vip" ? "VIP" : "модератора"} у <strong>${esc(el.dataset.roleRemove)}</strong>?`,
						"Снять",
					)
				)
					await action(
						"changeRole",
						{
							login: el.dataset.roleRemove,
							role: el.dataset.role,
							active: false,
							confirmed: true,
						},
						"Роль снята",
					);
			}),
	);
	document.querySelectorAll("[data-role-days]").forEach(
		(el) =>
			(el.onclick = async () => {
				if (
					await confirmDialog(
						"Указать срок роли",
						'<label class="b-field">Сколько дней у пользователя эта роль<input class="b-input" type="number" id="role-days" value="0" min="0" max="36500" required></label>',
						"Сохранить",
					)
				)
					await action(
						"roleDate",
						{
							userId: el.dataset.roleDays,
							role: el.dataset.role,
							days: Number($("role-days").value),
						},
						"Дата сохранена с отметкой «Вручную»",
					);
			}),
	);
	on("login", () => action("login"));
	on("open-login", () => action("openLogin"));
	on("cancel-login", () => action("cancelLogin"));
	on("logout", async () => {
		if (
			await confirmDialog(
				"Выйти из Twitch",
				"Статистика останется в базе. Сбор остановится до следующего входа.",
				"Выйти",
			)
		)
			await action("logout");
	});
	on("show-overlay", async () => {
		await saveOverlay();
		await action("showOverlay", query(), "Показ включён");
	});
	on("hide-overlay", () => action("hideOverlay", null, "Оверлей скрыт"));
	on("copy-url", () => action("copyUrl", null, "URL скопирован"));
	on("preview", () => action("preview"));
	on("obs-detect", () => action("obsDetect", null, "OBS подключён"));
	if ($("obs-auto"))
		$("obs-auto").onchange = (e) => action("obsAuto", e.target.checked);
	if ($("obs-form"))
		$("obs-form").onsubmit = async (e) => {
			e.preventDefault();
			const data = new FormData(e.target);
			await action(
				"obsConnect",
				{ port: Number(data.get("port")), password: data.get("password") },
				"OBS подключён",
			);
		};
	if ($("overlay-form")) {
		$("overlay-form").oninput = () => (dirty = true);
		$("overlay-form").onsubmit = async (e) => {
			e.preventDefault();
			await saveOverlay();
		};
		document
			.querySelectorAll('[name="block"]')
			.forEach((el) => (el.onchange = () => (dirty = true)));
	}
	if ($("settings-form")) {
		$("settings-form").oninput = () => (dirty = true);
		$("settings-form").onsubmit = async (e) => {
			e.preventDefault();
			const data = new FormData(e.target);
			try {
				await call("settings", {
					clientId: data.get("clientId"),
					stopwords: data.get("stopwords"),
					excluded: data.get("excluded"),
					closeToTray: data.has("closeToTray"),
					hideCommands: data.has("hideCommands"),
				});
				dirty = false;
				notify("Настройки сохранены");
				await refresh(true);
			} catch (err) {
				notify(err.message, true);
			}
		};
	}
	on("backup", async () => {
		const file = await action("backup");
		if (file) notify("Копия создана: " + file);
	});
	on("profile", () => action("openProfile"));
	on("demo", () => action("demo"));
	on("pin", async () => {
		const v = await call("taskbarPin");
		pinState =
			{
				pinned: "Закреплено",
				alreadyPinned: "Уже закреплено",
				manual: "Закрепите через меню значка на панели задач",
				unavailable:
					"Windows не разрешила закрепление. Используйте меню значка на панели задач.",
				testMode: "Недоступно в демо",
				foreground: "Сначала активируйте окно приложения",
				differentCopy: "Ярлык относится к другой копии приложения",
			}[v.state] || v.state;
		$("pin-status").textContent = pinState;
	});
}
async function saveOverlay() {
	const data = new FormData($("overlay-form"));
	await call("settings", {
		accent: data.get("accent"),
		background: data.get("background"),
		opacity: Number(data.get("opacity")),
		fontSize: Number(data.get("fontSize")),
		blocks: [...document.querySelectorAll('[name="block"]:checked')].map(
			(el) => el.value,
		),
	});
	dirty = false;
	notify("Оформление сохранено");
}
async function navigate(next) {
	if (
		dirty &&
		!(await confirmDialog(
			"Есть несохранённые изменения",
			"Покинуть раздел без сохранения?",
			"Не сохранять",
		))
	)
		return;
	dirty = false;
	tab = next;
	page = 0;
	render();
}
$("nav").innerHTML = sections
	.map(
		([id, label, i]) =>
			`<button class="b-nav" data-tab="${id}">${icon(i)}<span>${label}</span></button>`,
	)
	.join("");
document
	.querySelectorAll("[data-tab]")
	.forEach((el) => (el.onclick = () => navigate(el.dataset.tab)));
document.querySelectorAll("[data-window]").forEach(
	(el) =>
		(el.onclick = async () => {
			if (
				el.dataset.window === "windowClose" &&
				dirty &&
				!(await confirmDialog(
					"Несохранённые изменения",
					"Закрыть приложение без сохранения настроек?",
					"Закрыть",
				))
			)
				return;
			await call(el.dataset.window);
		}),
);
for (const id of ["session", "from", "to"])
	$(id).onchange = () => {
		page = 0;
		if (id !== "session") $("session").value = "all";
		else {
			$("from").value = "";
			$("to").value = "";
		}
		void refresh(true);
	};
$("clear-filter").onclick = () => {
	$("session").value = "all";
	$("from").value = "";
	$("to").value = "";
	void refresh(true);
};
$("refresh").onclick = () => refresh(true);
$("export").onclick = () => action("exportStats", query(), "Экспорт завершён");
$("collect").onclick = () =>
	action("settings", { collect: !state.settings.collect });
desk.onChanged(() => void refresh());
setInterval(() => void refresh(), 10000);
void refresh(true);
