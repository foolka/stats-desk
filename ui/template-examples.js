const TemplateExamples = (() => {
	const lines = `{{#rows}}
	<div class="b-rank">
		<span class="b-rank__place">{{rank}}</span>
		<span class="b-rank__portrait">
			{{initial}}
			<img class="b-rank__image" src="{{avatar}}" alt="">
		</span>
		<span class="b-rank__name">{{name}}</span>
		<strong class="b-rank__score">{{value}}</strong>
	</div>
{{/rows}}
<div class="b-ranking__empty">{{empty}}</div>`;
	const ranks = `.b-rank {
	display: flex;
	align-items: center;
	gap: .45em;
	height: 1.65em;
	min-width: 0;
	font-size: min(var(--size), 5vw, 6vh);
	border-bottom: 1px solid #ffffff20;
}
.b-rank__place {
	width: 1.3em;
	font-size: .72em;
	opacity: .8;
}
.b-rank__portrait {
	position: relative;
	display: var(--portrait);
	place-items: center;
	flex: none;
	width: 1.55em;
	height: 1.55em;
	overflow: hidden;
	border-radius: 50%;
	background: var(--accent);
	color: #12261f;
	font-size: .78em;
	font-weight: 700;
}
.b-rank__image {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.b-rank__image[src=""] {
	display: none;
}
.b-rank__name,
.b-rank__score {
	min-width: 0;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}
.b-rank__name {
	flex: 1;
}
.b-rank__score {
	color: var(--accent);
	max-width: 51%;
	font-variant-numeric: tabular-nums;
}
.b-ranking__empty {
	color: var(--accent);
	font-size: 20px;
}
.b-ranking__title {
	font-size: min(1.2em, 6vw);
	line-height: 1.2;
	font-weight: 800;
	overflow-wrap: anywhere;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	margin-bottom: 14px;
}`;
	const board = {
		html: `<section class="b-ranking">
	<div class="b-ranking__subtitle">{{subtitle}}</div>
	<div class="b-ranking__title">{{title}}</div>
	${lines.replaceAll("\n", "\n\t")}
	<div class="b-ranking__note">{{note}}</div>
</section>`,
		css: `.b-ranking {
	box-sizing: border-box;
	padding: 20px 24px;
	color: var(--text);
	background: var(--background);
	border: var(--border) solid var(--accent);
	border-radius: var(--radius);
	font-size: min(var(--size), 5vw);
}
.b-ranking__subtitle {
	color: var(--accent);
	text-transform: uppercase;
	font-size: 16px;
	font-weight: 700;
	margin-bottom: 6px;
}
.b-ranking__note {
	margin-top: 14px;
	font-size: 16px;
	opacity: .8;
}
${ranks}`,
	};
	const summary = {
		html: `<main class="b-recap">
	<div class="b-recap__heading">
		{{title}}
		<span class="b-recap__page">{{page}} / {{pages}}</span>
	</div>
	<div class="b-recap__columns">
		{{#blocks}}
			<div class="b-ranking" data-kind="{{key}}">
				<div class="b-ranking__title">{{block}}</div>
				${lines.replaceAll("\n", "\n\t\t\t\t")}
			</div>
		{{/blocks}}
	</div>
</main>`,
		css: `.b-recap {
	width: var(--width);
	margin: 104px auto;
	color: var(--text);
}
.b-recap__heading {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 30px;
	font-weight: 800;
	font-size: 58px;
	line-height: 1.2;
	max-height: 140px;
	overflow: hidden;
	overflow-wrap: anywhere;
	margin-bottom: 42px;
}
.b-recap__page {
	color: var(--accent);
	font-size: 30px;
	flex: none;
}
.b-recap__columns {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 24px;
}
.b-ranking {
	padding: 28px;
	background: var(--background);
	color: var(--text);
	font-size: min(var(--size), 32px);
	border-top: 6px solid var(--accent);
	border-radius: 8px;
}
${ranks}
.b-ranking .b-rank {
	font-size: min(var(--size), 30px);
}
.b-ranking[data-kind="summary"] .b-rank__portrait,
.b-ranking[data-kind="summary"] .b-rank__place,
.b-ranking[data-kind="words"] .b-rank__portrait {
	display: none;
}`,
	};
	const finale = {
		html: `<main class="b-goodbye">
	<div class="b-goodbye__stamp">{{stamp}}</div>
	<div class="b-goodbye__title">{{title}}</div>
	<div class="b-goodbye__subtitle">{{subtitle}}</div>
	<div class="b-goodbye__footer">{{footer}}</div>
</main>`,
		css: `.b-goodbye {
	height: 100%;
	display: grid;
	place-content: center;
	justify-items: center;
	text-align: center;
	gap: 30px;
	padding: 0 120px;
	overflow-wrap: anywhere;
	font-size: 42px;
}
.b-goodbye__title {
	font-size: 128px;
	font-weight: 900;
	white-space: pre-line;
	line-height: 1;
	color: #8dfbdc;
}
.b-goodbye__stamp {
	background: #ffe789;
	color: #211b28;
	padding: 10px 30px;
	font-weight: 800;
	transform: rotate(-4deg);
}
.b-goodbye__footer {
	font-size: 30px;
}`,
	};
	// Use the same vocabulary for the insertion menu and the external design brief.
	function groups(kind) {
		if (kind === "finale") return [["Тексты готового шаблона", Object.fromEntries(StatsFinale.BLOCKS.map(b => [b.key, b.label]))]];
		const list = [["Общие", StatsTemplates.fields[kind]]];
		if (kind === "summary") list.push(["Блок", StatsTemplates.blockFields, "blocks"]);
		list.push(["Строка", StatsTemplates.rowFields, "rows"]);
		return list;
	}
	// Copy only the public template contract, never the user's code, data or source address.
	function prompt(kind, form) {
		const board = kind === "board", summary = kind === "summary";
		const size = board ? StatsStreaks.settings(Object.fromEntries(new FormData(form))) : null;
		const canvas = board ? size.width + " × " + StatsStreaks.boardHeight(size.fontSize) : "1920 × 1080";
		const subject = summary ? "страница итогов эфира" : !board ? "финальный экран благодарности" :
			form.id === "streaks-form" ? "топ серий посещения эфиров" : "топ по команде чата";
		const brief = [
			`Оформи оверлей Stats Desk для OBS: ${subject}. Прозрачный холст ${canvas} px. Стиль: [опиши свои цвета и настроение].`,
			"Верни отдельно фрагмент HTML и CSS без html/head/body. Без JavaScript, iframe, внешних ресурсов, сетевых шрифтов и библиотек. Учитывай prefers-reduced-motion.",
			"Переменные подставляются только в HTML как текст. Сохраняй регистр. Используй только следующие поля:",
			...groups(kind).map(([label, fields, loop]) => label + (loop ? ` {{#${loop}}}…{{/${loop}}}` : "") + ": " +
				Object.entries(fields).map(([key, value]) => "{{" + key + "}} " + value).join(", ")),
		];
		if (summary) brief.push("На странице 1–3 блока. Внутри {{#blocks}}…{{/blocks}} помести заголовок {{block}} и цикл строк. Каждый блок сам оборачивается в section.stats-block и появляется по таймеру. Не задавай таймер и не меняй анимацию этой обёртки. --width задаёт ширину всей группы.");
		if (board || summary) brief.push(
			'Строки повторяй через {{#rows}}…{{/rows}} (0–10 строк). Не придумывай данные. Учитывай длинные ники, числа, проценты, пустые значения и {{empty}}. Для фото используй <img src="{{avatar}}" alt=""> поверх {{initial}}, скрой пустой src.',
			"В CSS доступны var(--accent), var(--text), var(--background), var(--size), var(--radius), var(--border).",
		);
		brief.push("Умести весь текст и тени на холсте. Лимит каждого поля: " + (kind === "finale" ? StatsFinale.LIMIT : StatsTemplates.LIMIT) + " символов.");
		return brief.join("\n\n");
	}
	return { board, summary, finale, groups, prompt };
})();
