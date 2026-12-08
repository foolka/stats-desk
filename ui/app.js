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
	["unfollows", "Отписки и возвраты", "user-minus"],
	["gifts", "Подарки", "gift"],
	["streaks", "Стрики", "flame"],
	["roles", "Роли", "shield-check"],
	["overlay", "Оверлей OBS", "monitor"],
	["finale", "Экран «Спасибо»", "party-popper"],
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
	followers: "Новые фолловеры",
	gifts: "Подаренные подписки",
};
let state,
	tab = "overview",
	search = "",
	sort = "messages",
	roleFilter = "",
	followSearch = "",
	roleColumns = StatsRoles.defaults(),
	onlineOnly = false,
	page = 0,
	pending = false,
	liveSummaryBusy = false,
	toastTimer,
	pinState = "";
const count = (n) => Number(n || 0).toLocaleString("ru"),
	date = (n, seconds = false) =>
		n
			? new Date(n).toLocaleString("ru", {
					day: "2-digit",
					month: "short",
					year: "numeric",
					hour: "2-digit",
					minute: "2-digit",
					...(seconds ? { second: "2-digit", hour12: false } : {}),
				})
			: "Неизвестно";
const duration = (n) =>
	`${Math.floor(n / 3600)} ч ${Math.floor((n % 3600) / 60)} мин`;
const icon = (name) => `<i data-lucide="${name}"></i>`;
// Keep enabled blocks and their display order independent.
function summaryBlocks(s) {
	return `<section class="b-section">
		<h2 class="b-heading">Блоки статистики</h2>
		<ol class="b-block-order" id="block-order">
			${s.blockOrder.map((key, index) => `
				<li class="b-block-order__item" data-block-key="${key}">
					<span class="b-block-order__number">${index + 1}</span>
					<label class="b-check b-block-order__choice">
						<input class="b-check__input" type="checkbox" name="block" value="${key}" ${s.blocks.includes(key) ? "checked" : ""}>
						${blockNames[key]}
					</label>
					<button class="b-icon" type="button" data-block-move="-1" title="Поднять: ${blockNames[key]}" aria-label="Поднять: ${blockNames[key]}" ${index === 0 ? "disabled" : ""}>${icon("arrow-up")}</button>
					<button class="b-icon" type="button" data-block-move="1" title="Опустить: ${blockNames[key]}" aria-label="Опустить: ${blockNames[key]}" ${index === s.blockOrder.length - 1 ? "disabled" : ""}>${icon("arrow-down")}</button>
				</li>`).join("")}
		</ol>
	</section>`;
}
// Only official avatar URLs are rendered; all names and event text are escaped.
function avatar(u) {
	return /^https:\/\/static-cdn\.jtvnw\.net\//i.test(u.avatar || "")
		? `<img class="b-avatar" src="${esc(u.avatar)}" alt="" loading="lazy">`
		: `<span class="b-avatar b-avatar--fallback">${esc((u.name || u.login || "?").slice(0, 2).toUpperCase())}</span>`;
}
function person(u) {
	const content = `${avatar(u)}<span class="b-person__text"><strong class="b-person__name">${esc(u.name || u.login)}</strong><span class="b-person__login">${esc(u.login || "")}</span></span>`;
	return u.login &&
		/^[a-z0-9_]{1,25}$/i.test(u.login) &&
		(u.user_id || u.id) !== "anonymous"
		? `<button class="b-person b-person--button" data-viewer-vip="${esc(u.login)}" data-viewer-id="${esc(u.user_id || u.id)}" title="VIP: @${esc(u.login)}">${content}</button>`
		: `<span class="b-person">${content}</span>`;
}
// The same action is available in the word table and the overview highlight.
function wordButton(word, featured = false) {
	return `
		<button
			class="b-word${featured ? " b-word--featured" : ""}"
			data-ignore-word="${esc(word.term)}"
			title="В игнор-лист: ${esc(word.label)}"
		>${esc(word.label)}</button>`;
}
function icons() {
	// Use a shared inset Lucide arrow without changing native select behavior.
	document.querySelectorAll("select.b-input--select").forEach((select) => {
		if (select.parentElement.classList.contains("b-select")) return;
		const wrapper = document.createElement("span");
		wrapper.className = "b-select";
		select.before(wrapper);
		wrapper.append(select);
		wrapper.insertAdjacentHTML(
			"beforeend",
			'<i class="b-select__chevron" data-lucide="chevron-down" aria-hidden="true"></i>',
		);
	});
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
// VIP capacity is supplied by the broadcaster, never inferred from attendance.
function vipSlotsPanel(slots) {
	const total = slots.capacity;
	const value = slots.checkedAt ? `Занято ${count(slots.used)}${total === null ? "" : ` из ${count(total)}`}` : `Известно VIP: ${count(slots.used)}`;
	const free = slots.checkedAt && total !== null ? slots.used > total ? "Лимит меньше занятого: проверьте указанное число." : `Свободно: ${count(total - slots.used)}` : total === null ? "Общий лимит не указан" : "Список ещё не сверен с Twitch";
	return `<form class="b-vip-slots" id="vip-slots-form">
		<div class="b-vip-slots__summary"><strong class="b-vip-slots__value" id="vip-slots-value">VIP · ${value}</strong><span class="b-muted">${free}</span><span class="b-muted">${slots.checkedAt ? `Сверено с Twitch: ${date(slots.checkedAt)}` : "Нажмите «Сверить с Twitch» для полного списка."}</span></div>
		<label class="b-vip-slots__field" for="vip-capacity">Всего мест VIP · вручную<input class="b-input" id="vip-capacity" type="number" min="0" max="1000" step="1" value="${total ?? ""}" placeholder="Не указано"></label>
		<button class="b-icon" type="submit" title="Сохранить лимит VIP" aria-label="Сохранить лимит VIP">${icon("save")}</button>
	</form>`;
}
function table(head, rows, filters = [], rowClasses = []) {
	if (!rows.length && !filters.length) return empty();
	return `
		<div class="b-table-wrap">
			<table class="b-table">
				<thead class="b-table__head">
					<tr class="b-table__tr">
						${head.map((h) => `<th class="b-table__th" scope="col">${h}</th>`).join("\n")}
					</tr>
					${filters.length ? `<tr class="b-table__tr">${filters.map((f) => `<td class="b-table__td b-table__td--filter">${f}</td>`).join("\n")}</tr>` : ""}
				</thead>
				<tbody class="b-table__body">
					${rows.length ? rows.map((r, i) => `<tr class="b-table__tr${rowClasses[i] ? " " + esc(rowClasses[i]) : ""}">${r.map((c) => `<td class="b-table__td">${c}</td>`).join("\n")}</tr>`).join("\n") : `<tr class="b-table__tr"><td class="b-table__td" colspan="${head.length}">${empty("Нет ролей с такими фильтрами")}</td></tr>`}
				</tbody>
			</table>
		</div>`;
}
// Each data column has its own filter; actions only reset the local view.
function rolesTable(rows) {
	const header = (key, label) =>
		`<button class="b-table__sort" data-role-sort="${key}" aria-label="Сортировать: ${label}">${label}${icon(roleColumns.sort === key ? (roleColumns.direction === "asc" ? "arrow-up" : "arrow-down") : "arrow-up-down")}</button>`;
	return table(
		[
			header("login", "Пользователь"),
			header("role", "Роль"),
			header("days", "Срок"),
			header("granted", "Дата выдачи"),
			"",
		],
		StatsRoles.select(rows, roleColumns, state.now).map((u) => [
			person(u),
			`<span class="b-tag ${u.role === "vip" ? "b-tag--pink" : ""}">${u.role === "vip" ? "VIP" : "Модератор"}</span>`,
			u.granted === null ? "Неизвестно" : `${StatsRoles.age(u, state.now)} дн.`,
			u.granted === null
				? "Неизвестно"
				: date(u.granted) +
					`<span class="b-cell-note">${u.source === "manual" ? "Указано вручную" : u.source === "app" ? "Через приложение" : "Событие Twitch"}</span>`,
			`<div class="b-actions"><button class="b-icon" data-role-days="${esc(u.user_id)}" data-role="${u.role}" title="Указать срок вручную">${icon("calendar-days")}</button><button class="b-icon b-icon--danger" data-role-remove="${esc(u.login)}" data-role="${u.role}" title="Снять роль">${icon("user-minus")}</button></div>`,
		]),
		[
			`<div class="b-role-filter"><input class="b-input" id="roles-search" data-role-filter="search" placeholder="Ник или имя" aria-label="Фильтр по пользователю"></div>`,
			`<div class="b-role-filter"><select class="b-input b-input--select" id="roles-kind" data-role-filter="role" aria-label="Фильтр по роли"><option value="">Все роли</option><option value="vip">VIP</option><option value="moderator">Модератор</option></select></div>`,
			`<div class="b-role-filter">
				<div class="b-role-filter__range">
					<input class="b-input" id="roles-min-days" data-role-filter="minDays" type="number" min="0" placeholder="От" aria-label="Срок от, дней">
					<input class="b-input" id="roles-max-days" data-role-filter="maxDays" type="number" min="0" placeholder="До" aria-label="Срок до, дней">
				</div>
				<select class="b-input b-input--select" id="roles-known" data-role-filter="known" aria-label="Известность срока"><option value="">Любой срок</option><option value="known">Известен</option><option value="unknown">Неизвестен</option></select>
			</div>`,
			`<div class="b-role-filter b-role-filter--dates">
				<input class="b-input" id="roles-from" data-role-filter="from" type="date" aria-label="Дата выдачи с">
				<input class="b-input" id="roles-to" data-role-filter="to" type="date" aria-label="Дата выдачи по">
				<select class="b-input b-input--select" id="roles-source" data-role-filter="source" aria-label="Источник даты"><option value="">Все источники</option><option value="manual">Вручную</option><option value="event">Twitch</option><option value="app">Приложение</option><option value="snapshot">Дата неизвестна</option></select>
			</div>`,
			`<button class="b-icon" id="roles-reset" title="Сбросить фильтры ролей" aria-label="Сбросить фильтры ролей">${icon("filter-x")}</button>`,
		],
	);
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
// The fixed control stays in sync even while an editor holds unsaved changes.
function updateLiveSummary() {
	if (!state) return;
	const visible = state.source.visible,
		current = state.report.current,
		button = $("live-summary");
	button.disabled = liveSummaryBusy || (!visible && !current);
	button.setAttribute("aria-pressed", String(visible));
	button.setAttribute("aria-busy", String(liveSummaryBusy));
	button.classList.toggle("b-live-summary__button--active", visible);
	$("live-summary-label").textContent = visible ? "Скрыть итоги" : "Итоги текущего стрима";
	button.title = visible ? "Скрыть итоги и экран Спасибо" : current ? "Показать текущий эфир в OBS" : "Текущий эфир не обнаружен";
	$("live-summary-status").textContent = visible
		? state.source.obsClients ? "Итоги включены · OBS подключён" : "Итоги включены · OBS ожидает подключения"
		: current
			? state.report.sessions.find((s) => s.id === current.sessionId)?.title || "Идёт эфир"
			: state.settings.collect ? "Текущий эфир не обнаружен" : "Сбор статистики приостановлен";
}
// Do not save or rerender form drafts when starting or stopping the live summary.
async function toggleLiveSummary() {
	if (liveSummaryBusy) return;
	liveSummaryBusy = true;
	updateLiveSummary();
	try {
		state.source = await call("toggleLiveSummary");
		notify(state.source.visible ? "Итоги текущего стрима отправлены в OBS" : "Итоги скрыты");
		await refresh();
	} catch (e) {
		notify(e.message, true);
	} finally {
		liveSummaryBusy = false;
		updateLiveSummary();
	}
}
async function refresh(force = false) {
	if (pending) return;
	pending = true;
	try {
		state = await call("state", query());
		updateLiveSummary();
		$("version").textContent =
			(state.demo ? "DEMO " : "") + state.version;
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
				`<option value="all">${$("from").value || $("to").value ? "Диапазон дат" : "Всё время наблюдения"}</option>` +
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
			(!StatsUnsaved.changes().length &&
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
	const drafts = StatsUnsaved.changes();
	const r = state.report,
		s = state.settings;
	$("title").textContent = sections.find((x) => x[0] === tab)[1];
	$("filters").hidden = ["roles", "streaks", "connect", "settings", "history"].includes(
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
			[...r.users].filter((u) => u.messages > 0).sort((a, b) => b.messages - a.messages),
			(u) => count(u.messages),
		)}${list(
			"Время в чате",
			[...r.users].filter((u) => u.presence > 0).sort((a, b) => b.presence - a.presence),
			(u) => duration(u.presence),
		)}</div><div class="b-highlights"><section class="b-highlight"><span class="b-muted">Слово периода</span>${r.words[0] ? wordButton(r.words[0], true) : '<strong class="b-highlight__word">Пока нет</strong>'}<span>${r.words[0] ? count(r.words[0].count) + " упоминаний" : ""}</span></section><section class="b-highlight"><span class="b-muted">Топ смайликов</span><div class="b-emotes">${r.emotes.map((e) => `<span class="b-emotes__item">${e.image ? `<img class="b-emotes__image" src="${esc(e.image)}" alt="${esc(e.label)}">` : `<strong>${esc(e.label)}</strong>`}<small>${count(e.count)}</small></span>`).join("") || "Пока нет"}</div></section></div>`;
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
		const visibleUsers = users.slice(page * 100, page * 100 + 100);
		const attendanceLabel = r.sessionSeconds !== null ? "Эфир" :
			$("from").value || $("to").value ? "Эфиры за период" : "Эфиры за всё время";
		html =
			`<div class="b-toolbar"><input class="b-input b-input--search" id="search" placeholder="Найти зрителя" value="${esc(search)}"><select class="b-input b-input--select" id="sort"><option value="messages">По сообщениям</option><option value="presence">По времени в чате</option><option value="gifts">По подаркам</option><option value="login">По нику</option></select><select class="b-input b-input--select" id="role-filter"><option value="">Все роли</option><option value="vip">VIP</option><option value="moderator">Модераторы</option></select><label class="b-check"><input class="b-check__input" type="checkbox" id="online-only" ${onlineOnly ? "checked" : ""}>В чате сейчас</label></div>` +
			(r.periodSeconds > 0 ? `
				<div class="b-attendance">
					<span>${attendanceLabel}: ${duration(r.periodSeconds)}</span>
					<span class="b-attendance__band b-attendance__band--low">Менее 30%</span>
					<span class="b-attendance__band b-attendance__band--medium">30–60%</span>
					<span class="b-attendance__band b-attendance__band--high">От 60%</span>
				</div>` : "") +
			table(
				[
					"Зритель",
					"Сообщения",
					"Время в чате",
					"Подарки",
					"Роли",
					"Последнее наблюдение",
				],
				visibleUsers.map((u) => [
					person(u) + (u.online ? '<span class="b-tag">В чате</span>' : ""),
					count(u.messages),
					duration(u.presence) + (u.attendance ? `<span class="b-cell-note">${u.attendance.percent}% ${r.sessionSeconds === null ? "времени эфиров" : "эфира"}</span>` : ""),
					count(u.gifts),
					u.roles
						.map(
							(k) =>
								`<span class="b-tag">${k === "vip" ? "VIP" : "Модератор"}</span>`,
						)
						.join(""),
					date(u.last_seen),
				]),
				[],
				visibleUsers.map((u) => u.attendance ? "b-table__tr--" + u.attendance.band : ""),
			) +
			`<div class="b-pager"><button class="b-icon" id="prev-page" title="Предыдущая страница">${icon("chevron-left")}</button><span>${page + 1} / ${Math.max(1, Math.ceil(users.length / 100))} · ${users.length} зрителей</span><button class="b-icon" id="next-page" title="Следующая страница">${icon("chevron-right")}</button></div>`;
	} else if (tab === "words") {
		html = `<div class="b-columns"><section><h2 class="b-heading">Популярные слова</h2>${table(
			["Слово", "Упоминаний"],
			r.words.map((w) => [wordButton(w), count(w.count)]),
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
		)}</section></div>
			<section class="b-section b-section--following" id="raid-history">
				<h2 class="b-heading">Входящие рейды · время ПК</h2>
				${table(
					["Когда", "Канал", "Привели зрителей"],
					r.raidsInHistory.map((u) => [
						`<time datetime="${new Date(u.at).toISOString()}">${esc(date(u.at, true))}</time>`,
						person(u),
						count(u.amount),
					]),
				)}
			</section>`;
	} else if (tab === "followers") {
		html = table(
			["Новый фолловер", "Дата"],
			r.followers.map((u) => [person(u), date(u.at)]),
		);
	} else if (tab === "unfollows") {
		const names = { follow: "Подписался", unfollow: "Отписался", refollow: "Подписался снова" };
		html = `<div class="b-toolbar"><input class="b-input b-input--search" id="follow-search" placeholder="Найти зрителя" value="${esc(followSearch)}" aria-label="Найти зрителя в истории отписок"></div>
			<div class="b-muted">Последняя сверка: ${esc(date(r.followerSnapshotAt))}. Проверка раз в 5 минут. Точное время отписки Twitch не сообщает; указан промежуток обнаружения. Мгновенные уходы и возвраты могут быть пропущены.</div>` +
			table(["Зритель", "Событие", "Когда", "Замечено", "Сейчас"], (r.followerChanges || []).filter(u => !followSearch || `${u.login} ${u.name}`.toLowerCase().includes(followSearch.toLowerCase())).map(u => [
				person(u), esc(names[u.kind]), u.exact ? esc(date(u.at)) : u.since ? `${esc(date(u.since))} — ${esc(date(u.at))}` : `Замечено: ${esc(date(u.at))}`,
				esc(date(u.detected)), u.active ? "Подписан" : "Не подписан",
			]));
	} else if (tab === "gifts") {
		html =
			list(
				"Кто подарил больше",
				[...r.gifters].sort((a, b) => b.gifts - a.gifts),
				(u) => count(u.gifts),
			) +
			`<h2 class="b-heading">История подарков</h2>` +
			table(
				["От кого", "Подписок", "Дата"],
				r.gifts.map((u) => [person(u), count(u.amount), date(u.at)]),
			);
	} else if (tab === "streaks") {
		html = StreaksEditor.markup(state, { esc, icon, table, person, date, count });
	} else if (tab === "finale") {
		html = FinaleEditor.markup(state, { esc, icon });
	} else if (tab === "roles") {
		html =
			vipSlotsPanel(r.vipSlots) +
			`<div class="b-toolbar"><button class="b-button b-button--primary" id="grant-role">${icon("user-plus")}Выдать роль</button><button class="b-button" id="sync-roles">${icon("refresh-cw")}Сверить с Twitch</button><span class="b-muted">Старые даты неизвестны, пока вы не укажете их вручную.</span></div>` +
			rolesTable(r.roles);
	} else if (tab === "overlay") {
		html = `<div class="b-toolbar">
			<button class="b-button b-button--primary" id="show-overlay">${icon("play")}Показать в OBS</button>
			<button class="b-button" id="hide-overlay">${icon("square")}Скрыть</button>
			<span class="b-tag">${state.source.visible ? "Показ включён" : "Скрыт"}</span>
		</div>
		${summaryBlocks(s)}
		<form id="overlay-form" class="b-section">
			<h2 class="b-heading">Оформление</h2>
			<div class="b-form-grid">
				<label class="b-field">Акцент<input class="b-input b-input--color" type="color" name="accent" value="${s.accent}"></label>
				<label class="b-field">Фон блока<input class="b-input b-input--color" type="color" name="background" value="${s.background}"></label>
				<label class="b-field">Плотность фона, %<input class="b-input" type="number" name="opacity" min="0" max="100" value="${s.opacity}"></label>
				<label class="b-field">Размер текста<input class="b-input" type="number" name="fontSize" min="20" max="48" value="${s.fontSize}"></label>
				<label class="b-field">Общая ширина блоков, %<input class="b-input" type="number" name="summaryWidth" min="55" max="94" value="${s.summaryWidth}" required></label>
				<label class="b-field">Затемнение всего слоя, %<input class="b-input" type="number" name="dimOpacity" min="0" max="100" value="${s.dimOpacity}"></label>
			</div>
			<button class="b-button" type="submit">${icon("save")}Сохранить оформление и порядок</button>
		</form>
		<section class="b-section">
			<h2 class="b-heading">Браузерный источник · 1920 × 1080</h2>
			<div class="b-url">
				<input class="b-input" id="source-url" readonly value="${esc(state.source.url)}">
				<button class="b-icon" id="copy-url" title="Скопировать URL">${icon("copy")}</button>
				<button class="b-icon" id="preview" title="Открыть предпросмотр">${icon("external-link")}</button>
			</div>
			<div class="b-muted b-spaced">${esc(state.recovery.status)}</div>
			<div class="b-toolbar">
				<button class="b-button" id="obs-detect">${icon("plug")}Подключить OBS</button>
				<label class="b-check"><input class="b-check__input" id="obs-auto" type="checkbox" ${state.recovery.enabled ? "checked" : ""}>Автозащита источника</label>
			</div>
			<details class="b-details">
				<summary class="b-details__summary">Подключение вручную</summary>
				<form id="obs-form" class="b-form-grid">
					<label class="b-field">Порт<input class="b-input" type="number" name="port" min="1024" max="65535" value="4455"></label>
					<label class="b-field">Пароль OBS WebSocket<input class="b-input" type="password" name="password" autocomplete="off"></label>
					<button class="b-button" type="submit">Подключить</button>
				</form>
			</details>
		</section>`;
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
		html = `
			<form id="settings-form">
				<section class="b-section">
					<h2 class="b-heading">Фильтры статистики</h2>
					<label class="b-field">Игнорируемые слова<textarea class="b-input b-input--area" name="stopwords" rows="6">${esc(s.stopwords)}</textarea></label>
					<label class="b-field">Исключённые ники<input class="b-input" name="excluded" value="${esc(s.excluded)}"></label>
					<label class="b-check"><input class="b-check__input" type="checkbox" name="hideCommands" ${s.hideCommands ? "checked" : ""}>Не учитывать команды в популярных словах</label>
				</section>
				<section class="b-section">
					<h2 class="b-heading">Приложение</h2>
					<label class="b-check"><input class="b-check__input" type="checkbox" name="closeToTray" ${s.closeToTray ? "checked" : ""}>Крестик сворачивает в трей</label>
					<label class="b-field">Twitch Client ID<input class="b-input" name="clientId" value="${esc(s.clientId)}" autocomplete="off"></label>
				</section>
				<div class="b-form-actions"><button class="b-button b-button--primary" type="submit">${icon("save")}Сохранить</button></div>
			</form>
			<section class="b-section">
				<h2 class="b-heading">Данные</h2>
				<div class="b-toolbar">
					<button class="b-button" id="backup">${icon("archive")}Резервная копия</button>
					<button class="b-button" id="profile">${icon("folder")}Папка данных</button>
					<button class="b-button" id="pin">${icon("pin")}Закрепить на панели задач</button>
					<button class="b-button" id="demo">${icon("flask-conical")}Демо</button>
				</div>
				<div class="b-path">${esc(state.profile)}</div>
				<div class="b-muted" id="pin-status">${esc(pinState)}</div>
			</section>`;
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
	StatsUnsaved.mount(drafts);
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
	StreaksEditor.bind(state, { call, refresh, notify, drafts: StatsUnsaved });
	FinaleEditor.bind(state, { call, refresh, notify, confirmDialog, drafts: StatsUnsaved });
	const on = (id, fn) => {
		if ($(id)) $(id).onclick = fn;
	};
	document.querySelectorAll("[data-ignore-word]").forEach((el) => {
		el.onclick = async () => {
			const word = el.dataset.ignoreWord;
			if (await confirmDialog("В игнор-лист", `Больше не учитывать слово <strong>«${esc(word)}»</strong> в популярных словах?`, "Игнорировать")) {
				await action("ignoreWord", word, `«${word}» добавлено в игнор-лист`);
			}
		};
	});
	document.querySelectorAll("[data-viewer-vip]").forEach((el) => {
		el.onclick = async () => {
			const login = el.dataset.viewerVip;
			const role = state.report.roles.find(
				(r) => r.user_id === el.dataset.viewerId,
			);
			if (role?.role === "vip") return notify(`У @${login} уже есть VIP.`);
			if (role?.role === "moderator")
				return notify(
					`@${login}: модератор. Twitch не разрешает совмещать эту роль с VIP.`,
					true,
				);
			if (state.channel?.id === el.dataset.viewerId)
				return notify("Владельцу канала нельзя выдать VIP.", true);
			if (
				await confirmDialog(
					"Выдать VIP",
					`Выдать VIP пользователю <strong>@${esc(login)}</strong>?`,
					"Выдать VIP",
				)
			)
				await action(
					"changeRole",
					{ login, role: "vip", active: true, confirmed: true },
					`VIP выдан: @${login}`,
				);
		};
	});
	document.querySelectorAll("[data-role-filter]").forEach((el) => {
		el.value = roleColumns[el.dataset.roleFilter];
		const update = () => {
			roleColumns[el.dataset.roleFilter] = el.value;
			const id = el.id,
				start = el.selectionStart,
				end = el.selectionEnd;
			render();
			$(id).focus();
			if (start !== null && start !== undefined)
				$(id).setSelectionRange(start, end);
		};
		if (el.tagName === "SELECT" || el.type === "date") el.onchange = update;
		else el.oninput = update;
	});
	document.querySelectorAll("[data-role-sort]").forEach((el) => {
		el.closest("th").setAttribute(
			"aria-sort",
			roleColumns.sort === el.dataset.roleSort
				? roleColumns.direction === "asc"
					? "ascending"
					: "descending"
				: "none",
		);
		el.onclick = () => {
			roleColumns.direction =
				roleColumns.sort === el.dataset.roleSort &&
				roleColumns.direction === "asc"
					? "desc"
					: "asc";
			roleColumns.sort = el.dataset.roleSort;
			render();
			document.querySelector(`[data-role-sort="${roleColumns.sort}"]`).focus();
		};
	});
	on("roles-reset", () => {
		roleColumns = StatsRoles.defaults();
		render();
	});
	if ($("follow-search")) $("follow-search").oninput = e => {
		followSearch = e.target.value;
		const pos = e.target.selectionStart;
		render(); $("follow-search").focus(); $("follow-search").setSelectionRange(pos, pos);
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
	if ($("vip-slots-form")) {
		$("vip-slots-form").onsubmit = async (event) => {
			event.preventDefault();
			if (!event.currentTarget.reportValidity()) return;
			const input = $("vip-capacity").value;
			const submitted = StatsUnsaved.snapshot();
			try {
				state.settings = await call("settings", { vipCapacity: input === "" ? null : Number(input) });
				state.report.vipSlots.capacity = state.settings.vipCapacity;
				StatsUnsaved.accept(submitted);
				await refresh(true);
				notify("Лимит VIP сохранён");
			} catch (error) { notify(error.message, true); }
		};
	}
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
		try {
			await saveOverlay();
			await action("showOverlay", query(), "Показ включён");
		} catch (error) {
			notify(error.message, true);
		}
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
		$("overlay-form").onsubmit = async (e) => {
			e.preventDefault();
			try {
				await saveOverlay();
			} catch (error) {
				notify(error.message, true);
			}
		};
		$("block-order").onclick = (e) => {
			const button = e.target.closest("[data-block-move]");
			if (!button || button.disabled) return;
			const row = button.closest("[data-block-key]"),
				up = button.dataset.blockMove === "-1",
				other = up ? row.previousElementSibling : row.nextElementSibling;
			if (!other) return;
			if (up) other.before(row);
			else other.after(row);
			const rows = [...$("block-order").children];
			rows.forEach((item, i) => {
				item.querySelector(".b-block-order__number").textContent = i + 1;
				item.querySelector('[data-block-move="-1"]').disabled = i === 0;
				item.querySelector('[data-block-move="1"]').disabled = i === rows.length - 1;
			});
			(button.disabled ? row.querySelector('[data-block-move]:not(:disabled)') : button)?.focus();
		};
	}
	if ($("settings-form")) {
		$("settings-form").onsubmit = async (e) => {
			e.preventDefault();
			const data = new FormData(e.target);
			const submitted = StatsUnsaved.snapshot();
			try {
				state.settings = await call("settings", {
					clientId: data.get("clientId"),
					stopwords: data.get("stopwords"),
					excluded: data.get("excluded"),
					closeToTray: data.has("closeToTray"),
					hideCommands: data.has("hideCommands"),
				});
				StatsUnsaved.accept(submitted);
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
	if (!$("overlay-form").reportValidity()) throw Error("Проверьте поля оформления.");
	const data = new FormData($("overlay-form"));
	const submitted = StatsUnsaved.snapshot();
	state.settings = await call("settings", {
		accent: data.get("accent"),
		background: data.get("background"),
		opacity: Number(data.get("opacity")),
		dimOpacity: Number(data.get("dimOpacity")),
		fontSize: Number(data.get("fontSize")),
		summaryWidth: Number(data.get("summaryWidth")),
		blockOrder: [...document.querySelectorAll("[data-block-key]")].map((el) => el.dataset.blockKey),
		blocks: [...document.querySelectorAll('[name="block"]:checked')].map(
			(el) => el.value,
		),
	});
	StatsUnsaved.accept(submitted);
	notify("Оформление сохранено");
}
// Show exact fields and return to the first pending edit when the user stays.
async function confirmUnsaved(closing = false) {
	const changes = StatsUnsaved.changes();
	if (!changes.length) return true;
	const body = `
		<div>Не сохранено:</div>
		<ul class="b-dialog__changes">
			${changes.map(item => `
				<li class="b-dialog__change">
					${esc(item.section)}: ${esc(item.label)}${item.key === "vip-slots-form:vip-capacity" ? ` · ${esc(item.previous === "" ? "не указано" : item.previous)} → ${esc(item.value === "" ? "не указано" : item.value)}` : ""}
				</li>`).join("\n")}
		</ul>
		<div>${closing ? "Закрыть приложение" : "Покинуть раздел"} без этих изменений? Уже сохранённые данные и выполненные изменения ролей останутся.</div>`;
	const leave = await confirmDialog("Есть несохранённые изменения", body, "Не сохранять");
	if (leave) StatsUnsaved.clear();
	else StatsUnsaved.focus();
	return leave;
}
async function navigate(next) {
	if (next === tab || !await confirmUnsaved()) return;
	StatsUnsaved.clear();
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
				!await confirmUnsaved(true)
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
$("live-summary").onclick = toggleLiveSummary;
$("export").onclick = () => action("exportStats", query(), "Экспорт завершён");
$("collect").onclick = () =>
	action("settings", { collect: !state.settings.collect });
desk.onChanged(() => void refresh());
setInterval(() => void refresh(), 10000);
void refresh(true);
