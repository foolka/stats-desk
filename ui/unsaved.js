const StatsUnsaved = (() => {
	const forms = {
		"vip-slots-form": "Роли",
		"settings-form": "Настройки",
		"overlay-form": "Оверлей OBS",
		"streaks-form": "Стрики",
		"command-form": "Команды",
		"finale-form": "Экран «Спасибо»",
	};
	let baseline = new Map();
	const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

	// Labels come from the interface, never from the viewer's entered text.
	function label(element) {
		if (element.getAttribute("aria-label")) return element.getAttribute("aria-label");
		const copy = element.labels?.[0]?.cloneNode(true);
		copy?.querySelectorAll("input, textarea, select").forEach(node => node.remove());
		return copy?.textContent.trim().replace(/\s+/g, " ") || (element.name === "mode" ? "Шаблон экрана" : element.name || element.id);
	}

	// Track saved editors only; role filters and confirmation dialogs are not drafts.
	function snapshot() {
		const result = [];
		for (const [id, section] of Object.entries(forms)) {
			const form = document.getElementById(id);
			if (!form) continue;
			const elements = [...form.querySelectorAll("input, textarea, select")];
			if (id === "overlay-form") elements.push(...document.querySelectorAll('#block-order [name="block"]'));
			for (const element of elements) {
				if (["file", "submit", "button"].includes(element.type) || element.readOnly) continue;
				const key = `${id}:${element.name || element.id}${element.name === "block" ? ":" + element.value : ""}`;
				const value = element.type === "checkbox" ? element.checked : element.type === "number" && element.value !== "" ? Number(element.value) : element.value;
				result.push({ key, section, label: label(element), value, element });
			}
			if (id === "overlay-form") result.push({ key: "overlay-form:blockOrder", section, label: "Порядок блоков", value: [...document.querySelectorAll("[data-block-key]")].map(el => el.dataset.blockKey), element: document.getElementById("block-order") });
		}
		return result;
	}

	// A reverted edit is clean, even if input/change events have fired.
	function changes() {
		return snapshot().filter(item => baseline.has(item.key) && !equal(item.value, baseline.get(item.key))).map(item => ({ ...item, previous: baseline.get(item.key) }));
	}

	// Update ranks after drag, keyboard buttons or draft restoration.
	function numberBlocks(list) {
		[...list.children].forEach((row, index, rows) => {
			row.querySelector(".b-block-order__number").textContent = index + 1;
			row.querySelector('[data-block-move="-1"]').disabled = index === 0;
			row.querySelector('[data-block-move="1"]').disabled = index === rows.length - 1;
		});
		list.dispatchEvent(new Event("orderchange"));
	}
	// Preserve pending values across polling, filters and completed role actions.
	function mount(drafts = []) {
		const fields = snapshot();
		baseline = new Map(fields.map(item => [item.key, item.value]));
		for (const draft of drafts) {
			const field = fields.find(item => item.key === draft.key);
			if (!field) continue;
			if (field.key === "overlay-form:blockOrder") {
				for (const key of draft.value) {
					const row = [...field.element.children].find(el => el.dataset.blockKey === key);
					if (row) field.element.append(row);
				}
				numberBlocks(field.element);
			} else if (field.element.type === "checkbox") field.element.checked = draft.value;
			else field.element.value = draft.value;
		}
	}

	// A delayed save acknowledges only the submitted values, not newer edits.
	function accept(submitted) {
		for (const item of submitted) if (item.element.isConnected) baseline.set(item.key, item.value);
	}
	function clear() { baseline.clear(); }
	function focus() {
		const changed = changes();
		const item = changed.find(entry => entry.element.getClientRects().length);
		if (!item) return;
		item.element.scrollIntoView({ block: "center" });
		item.element.focus({ preventScroll: true });
	}
	return { snapshot, changes, mount, accept, clear, focus, numberBlocks };
})();
