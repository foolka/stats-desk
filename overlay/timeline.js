(function (root) {
	const STAGGER = 3000, ENTER = 700, HOLD = 5000, EXIT = 350;
	// Hold each completed group for five seconds; continue straight into the next group or finale.
	function timeline(elapsed, count) {
		const total = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
		let phase = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
		for (let page = 0; page < Math.ceil(total / 3); page++) {
			const size = Math.min(3, total - page * 3),
				leaveAt = (size - 1) * STAGGER + ENTER + HOLD,
				duration = leaveAt + EXIT;
			if (phase < duration) return {
				page, cycle: page, phase, visible: true, finale: false,
				leaving: phase >= leaveAt,
				shown: Math.min(size, Math.floor(phase / STAGGER) + 1),
			};
			phase -= duration;
		}
		return { page: Math.ceil(total / 3), cycle: "finale", phase, visible: false, finale: true, leaving: false, shown: 0 };
	}
	if (typeof module !== "undefined") module.exports = { timeline };
	else root.StatsTimeline = { timeline };
})(globalThis);
