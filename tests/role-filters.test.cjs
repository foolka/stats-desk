const { test } = require("node:test");
const assert = require("node:assert/strict");
const roles = require("../ui/roles.js");
const now = new Date(2026, 10, 28, 12).getTime();
const day = 86400000;
const rows = [
	{
		login: "alice",
		name: "Alice",
		role: "vip",
		granted: now - 10 * day,
		source: "manual",
	},
	{
		login: "bob",
		name: "Боб",
		role: "moderator",
		granted: now,
		source: "event",
	},
	{
		login: "carol",
		name: "Carol",
		role: "vip",
		granted: null,
		source: "snapshot",
	},
	{
		login: "dan",
		name: "Dan",
		role: "vip",
		granted: now - 20 * day,
		source: "app",
	},
];
const select = (filter) => roles.select(rows, filter, now).map((r) => r.login);
test("role name filter accepts mentions, display names and mixed case", () => {
	assert.deepEqual(select({ search: " @ALICE " }), ["alice"]);
	assert.deepEqual(select({ search: "боб" }), ["bob"]);
});
test("role type filter excludes other roles", () => {
	assert.deepEqual(select({ role: "moderator" }), ["bob"]);
});
test("role age bounds include zero and exclude unknown dates", () => {
	assert.deepEqual(select({ minDays: "0", maxDays: "0" }), ["bob"]);
	assert.deepEqual(select({ minDays: "10", maxDays: "20" }), ["alice", "dan"]);
	assert.deepEqual(select({ minDays: "20", maxDays: "10" }), []);
});
test("unknown and known role dates can be selected explicitly", () => {
	assert.deepEqual(select({ known: "unknown" }), ["carol"]);
	assert.deepEqual(select({ known: "known" }), ["alice", "bob", "dan"]);
});
test("role date bounds include the whole local calendar day", () => {
	assert.deepEqual(select({ from: "2026-11-28", to: "2026-11-28" }), ["bob"]);
	assert.deepEqual(select({ from: "2026-11-08", to: "2026-11-18" }), [
		"alice",
		"dan",
	]);
});
test("role filters combine without changing stored rows", () => {
	const before = JSON.stringify(rows);
	assert.deepEqual(select({ role: "vip", minDays: "5", source: "manual" }), [
		"alice",
	]);
	assert.deepEqual(select({ source: "snapshot" }), ["carol"]);
	assert.equal(JSON.stringify(rows), before);
});
test("each role data column supports sorting and unknown values stay last", () => {
	assert.deepEqual(select({ sort: "login", direction: "desc" }), [
		"dan",
		"carol",
		"bob",
		"alice",
	]);
	assert.deepEqual(select({ sort: "role" }), ["bob", "alice", "carol", "dan"]);
	assert.deepEqual(select({ sort: "days" }), ["bob", "alice", "dan", "carol"]);
	assert.deepEqual(select({ sort: "days", direction: "desc" }), [
		"dan",
		"alice",
		"bob",
		"carol",
	]);
	assert.deepEqual(select({ sort: "granted" }), [
		"dan",
		"alice",
		"bob",
		"carol",
	]);
});
