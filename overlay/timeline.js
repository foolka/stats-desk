(function (root) {
	// Three staggered cards, five seconds together, a short exit, then a blank pause.
	function timeline(elapsed, count) {
		const pages = Math.max(1, Math.ceil(count / 3)),
			duration = 16500;
		const cycle = Math.max(0, elapsed),
			page = Math.floor(cycle / duration) % pages,
			phase = cycle % duration;
		return {
			page,
			cycle: Math.floor(cycle / duration),
			phase,
			visible: phase < 11500,
			leaving: phase >= 11000 && phase < 11500,
			shown: phase >= 11000 ? 3 : Math.min(3, Math.floor(phase / 3000) + 1),
		};
	}
	if (typeof module !== "undefined") module.exports = { timeline };
	else root.StatsTimeline = { timeline };
})(globalThis);
