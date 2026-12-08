const BUILD = "__BUILD__",
	key = location.hash.slice(1),
	client = Math.random().toString(36).slice(2);
const preview = new URLSearchParams(location.search).get("preview") === "1";
const board = document.getElementById("board"),
	cards = document.getElementById("cards"),
	finale = document.getElementById("finale");
let output = null,
	streakOutput = null,
	streakStamp = "",
	offset = 0,
	stamp = "",
	timer,
	failures = 0;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
// Raster masks reveal small squares, with a faster fine-grained disintegration on exit.
function pixels(el, exit = false) {
	if (reduced) {
		el.style.visibility = exit ? "hidden" : "visible";
		return;
	}
	const canvas = document.createElement("canvas"),
		ctx = canvas.getContext("2d");
	canvas.width = exit ? 60 : 28;
	canvas.height = exit ? 50 : 24;
	const order = Array.from({ length: canvas.width * canvas.height }, (_, i) => i);
	for (let i = order.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[order[i], order[j]] = [order[j], order[i]];
	}
	const start = performance.now(),
		duration = exit ? 350 : 700;
	el.style.visibility = "visible";
	function frame(now) {
		if (!el.isConnected) return;
		const progress = Math.min(1, (now - start) / duration),
			visible = Math.floor(order.length * (exit ? 1 - progress : progress));
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = "#fff";
		for (let i = 0; i < visible; i++)
			ctx.fillRect(order[i] % canvas.width, Math.floor(order[i] / canvas.width), 1, 1);
		el.style.maskImage = `url(${canvas.toDataURL()})`;
		el.style.maskSize = "100% 100%";
		el.style.filter = `blur(${(exit ? progress : 1 - progress) * 7}px)`;
		if (progress < 1) requestAnimationFrame(frame);
		else {
			el.style.maskImage = "none";
			el.style.filter = "none";
			if (exit) el.style.visibility = "hidden";
		}
	}
	requestAnimationFrame(frame);
}
// Build only the selected, already aggregated public blocks using text nodes.
function makeCard(card) {
	const el = document.createElement("section");
	el.className = "stat-card";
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
function render() {
	const shade = document.getElementById("shade");
	shade.hidden = !output;
	shade.style.opacity = (output?.style.dimOpacity ?? 65) / 100;
	const streakHost = document.getElementById("streaks");
	streakHost.hidden = !streakOutput || Date.now() + offset >= streakOutput.expiresAt;
	if (!streakHost.hidden && streakStamp !== streakOutput.id) {
		StatsStreaks.render(streakHost, streakOutput.rows, streakOutput.style);
		streakStamp = streakOutput.id;
		pixels(streakHost);
	}
	if (streakHost.hidden) streakStamp = "";
	if (!output) {
		board.hidden = true;
		finale.hidden = true;
		cards.replaceChildren();
		stamp = "";
		return;
	}
	const state = StatsTimeline.timeline(Date.now() + offset - output.startedAt, output.cards.length),
		next = output.id + ":" + state.cycle;
	board.hidden = !state.visible;
	if (!state.finale) finale.hidden = true;
	if (state.finale) {
		if (stamp !== next) {
			stamp = next;
			cards.replaceChildren();
			if (StatsFinale.render(finale, output.style.finale)) pixels(finale);
		}
		shade.hidden = finale.hidden;
		return;
	}
	if (stamp !== next) {
		stamp = next;
		cards.replaceChildren(...output.cards.slice(state.page * 3, state.page * 3 + 3).map(makeCard));
		document.getElementById("heading").textContent = output.title;
		document.getElementById("page").textContent = `${state.page + 1} / ${Math.ceil(output.cards.length / 3)}`;
		board.style.setProperty("--accent", output.style.accent);
		board.style.setProperty(
			"--background",
			output.style.background +
				Math.round(output.style.opacity * 2.55)
					.toString(16)
					.padStart(2, "0"),
		);
		board.style.setProperty("--size", output.style.fontSize + "px");
		const width = 1920 * (output.style.summaryWidth ?? 82) / 100;
		board.style.width = width + "px";
		board.style.left = (1920 - width) / 2 + "px";
		for (const el of cards.querySelectorAll(".stat-card__name")) {
			let size = output.style.fontSize;
			while ((el.scrollHeight > 55 || el.scrollWidth > el.clientWidth) && size > 16)
				el.style.fontSize = --size + "px";
		}
	}
	[...cards.children].forEach((el, i) => {
		if (state.leaving && !el.dataset.exit) {
			el.dataset.exit = "1";
			pixels(el, true);
		} else if (i < state.shown && !el.dataset.enter) {
			el.dataset.enter = "1";
			pixels(el);
		}
	});
}
async function poll() {
	try {
		const response = await fetch(`/state?client=${client}&build=${BUILD}&preview=${preview ? "1" : "0"}`, {
			headers: { Authorization: "Bearer " + key },
			cache: "no-store",
			signal: AbortSignal.timeout(5000),
		});
		if (!response.ok) throw Error("Disconnected");
		const data = await response.json();
		if (data.reload) {
			location.replace(location.pathname + location.search + "#" + key);
			location.reload();
			return;
		}
		offset = data.now - Date.now();
		output = data.output;
		streakOutput = data.streaks;
		failures = 0;
		render();
	} catch {
		if (++failures >= 3) {
			output = null;
			streakOutput = null;
			render();
		}
	} finally {
		timer = setTimeout(poll, 1000);
	}
}
setInterval(render, 100);
void poll();
addEventListener("beforeunload", () => clearTimeout(timer));
