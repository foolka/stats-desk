// Shared pure filtering keeps UI and regression tests on the same rules.
(function (root) {
	const defaults = () => ({
		search: "",
		role: "",
		known: "",
		minDays: "",
		maxDays: "",
		from: "",
		to: "",
		source: "",
		sort: "login",
		direction: "asc",
	});
	const age = (row, now) =>
		row.granted === null
			? null
			: Math.max(0, Math.floor((now - row.granted) / 86400000));
	const numeric = (value, fallback) =>
		value === "" ? fallback : Number(value);
	// Unknown dates never behave like zero days or a date in 1970.
	function select(rows, input, now) {
		const f = { ...defaults(), ...input };
		const search = f.search.trim().replace(/^@/, "").toLocaleLowerCase("ru");
		const min = numeric(f.minDays, 0),
			max = numeric(f.maxDays, Infinity);
		const from = f.from ? Date.parse(f.from + "T00:00:00") : -Infinity;
		const to = f.to ? Date.parse(f.to + "T23:59:59.999") : Infinity;
		const result = rows.filter((row) => {
			const days = age(row, now),
				known = days !== null;
			return (
				(!search ||
					(row.login + " " + row.name)
						.toLocaleLowerCase("ru")
						.includes(search)) &&
				(!f.role || row.role === f.role) &&
				(!f.known || known === (f.known === "known")) &&
				(!(f.minDays !== "" || f.maxDays !== "") ||
					(known && days >= min && days <= max)) &&
				(!(f.from || f.to) ||
					(known && row.granted >= from && row.granted <= to)) &&
				(!f.source || row.source === f.source)
			);
		});
		const value = (row) => (f.sort === "days" ? age(row, now) : row[f.sort]);
		return result.sort((a, b) => {
			const av = value(a),
				bv = value(b);
			if (av === null || bv === null)
				return av === bv
					? a.login.localeCompare(b.login)
					: av === null
						? 1
						: -1;
			const delta =
				typeof av === "number"
					? av - bv
					: String(av).localeCompare(String(bv), "ru", { sensitivity: "base" });
			return (
				(f.direction === "desc" ? -delta : delta) ||
				a.login.localeCompare(b.login)
			);
		});
	}
	const api = { defaults, age, select };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.StatsRoles = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
