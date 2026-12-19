const StatsSummary = (() => {
	// Build only the selected, already aggregated public blocks using text nodes.
	function makeCard(card) {
		const el = document.createElement("section");
		el.className = "stat-card";
		if (card.key?.startsWith("command:")) el.classList.add("stat-card--command");
		const title = document.createElement("div");
		title.className = "stat-card__title";
		title.textContent = card.title;
		el.append(title);
		for (const row of card.rows) {
			const line = document.createElement("div");
			line.className = "stat-card__row";
			if (row.avatar && /^https:\/\/static-cdn\.jtvnw\.net\//i.test(row.avatar)) {
				const img = document.createElement("img");
				img.className = "stat-card__image";
				img.src = row.avatar;
				img.alt = "";
				line.append(img);
			}
			const name = document.createElement("div");
			name.className = "stat-card__name";
			name.textContent = row.name;
			const value = document.createElement("div");
			value.className = "stat-card__value";
			value.textContent = row.value;
			line.append(name, value);
			el.append(line);
		}
		if (!card.rows.length) {
			const empty = document.createElement("div");
			empty.className = "stat-card__empty";
			empty.textContent = "Пока нет данных";
			el.append(empty);
		}
		return el;
	}
	// Render the same page at its native 1920 × 1080 coordinates, also in a scaled editor.
	function render(board, style, title, items, page, pages) {
		const cards = board.querySelector(".board__cards");
		cards.replaceChildren(...items.map(makeCard));
		board.querySelector(".board__heading").textContent = title;
		board.querySelector(".board__page").textContent = page + " / " + pages;
		board.style.setProperty("--accent", style.accent);
		board.style.setProperty(
			"--background",
			style.background +
				Math.round(style.opacity * 2.55)
					.toString(16)
					.padStart(2, "0"),
		);
		board.style.setProperty("--size", style.fontSize + "px");
		const width = 1920 * (style.summaryWidth ?? 82) / 100;
		board.style.width = width + "px";
		board.style.left = (1920 - width) / 2 + "px";
		for (const card of cards.children) {
			const rows = card.querySelectorAll(".stat-card__row");
			if (!rows.length) continue;
			const title = card.querySelector(".stat-card__title");
			let titleSize = 28;
			while (title.offsetHeight > 72 && titleSize > 16) title.style.fontSize = --titleSize + "px";
			const bounds = card.getBoundingClientRect();
			const scale = bounds.height / card.offsetHeight || 1;
			const space = (bounds.bottom - rows[0].getBoundingClientRect().top) / scale - 30;
			const height = Math.min(65, Math.floor(space / rows.length));
			card.style.setProperty("--row-height", height + "px");
			card.style.setProperty("--row-size", Math.min(style.fontSize, Math.floor(height * 0.69)) + "px");
		}
		for (const el of cards.querySelectorAll(".stat-card__name,.stat-card__value")) {
			let size = parseFloat(getComputedStyle(el).fontSize);
			while ((el.scrollHeight > el.parentElement.clientHeight - 2 || el.scrollWidth > el.clientWidth) && size > 12)
				el.style.fontSize = --size + "px";
		}
	}
	return { render };
})();
