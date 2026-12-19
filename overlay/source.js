const BUILD = "__BUILD__",
	key = location.hash.slice(1),
	client = Math.random().toString(36).slice(2);
const preview = new URLSearchParams(location.search).get("preview") === "1";
const board = document.getElementById("board"),
	customPage = document.getElementById("summary-custom"),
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
// Apply the live timeline only in the browser source.
function render() {
	const shade = document.getElementById("shade");
	shade.hidden = !output;
	shade.style.opacity = (output?.style.dimOpacity ?? 65) / 100;
	const streakHost = document.getElementById("streaks");
	streakHost.hidden = !streakOutput || Date.now() + offset >= streakOutput.expiresAt;
	if (!streakHost.hidden && streakStamp !== streakOutput.id) {
		StatsStreaks.render(streakHost, streakOutput.rows, streakOutput.style, streakOutput);
		streakStamp = streakOutput.id;
		pixels(streakHost);
	}
	if (streakHost.hidden) {
		if (streakStamp) streakHost.replaceChildren();
		streakStamp = "";
	}
	if (!output) {
		board.hidden = true;
		customPage.hidden = true;
		if (customPage.childElementCount) customPage.replaceChildren();
		finale.hidden = true;
		if (finale.childElementCount) finale.replaceChildren();
		cards.replaceChildren();
		stamp = "";
		return;
	}
	const state = StatsTimeline.timeline(Date.now() + offset - output.startedAt, output.cards.length),
		next = output.id + ":" + state.cycle;
	const custom = state.visible && !!StatsTemplates.active(output.style.summaryTemplate);
	board.hidden = !state.visible || custom;
	customPage.hidden = !custom;
	if (!custom && customPage.childElementCount) customPage.replaceChildren();
	if (!state.finale && !finale.hidden) {
		finale.hidden = true;
		finale.replaceChildren();
	}
	if (custom) {
		if (stamp !== next) {
			cards.replaceChildren();
			customPage.replaceChildren();
			const page = output.cards.slice(state.page * 3, state.page * 3 + 3);
			StatsTemplates.summary(customPage, output.style, output.title, page, state.page + 1, Math.ceil(output.cards.length / 3), state.phase);
			stamp = next;
		}
		const frame = customPage.firstElementChild;
		if (state.leaving && !frame.dataset.exit) {
			frame.dataset.exit = "1";
			pixels(frame, true);
		}
		return;
	}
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
		StatsSummary.render(board, output.style, output.title,
			output.cards.slice(state.page * 3, state.page * 3 + 3), state.page + 1, Math.ceil(output.cards.length / 3));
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
