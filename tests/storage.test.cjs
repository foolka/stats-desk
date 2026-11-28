const { test } = require("node:test"),
	assert = require("node:assert/strict"),
	fs = require("node:fs"),
	os = require("node:os"),
	path = require("node:path");
const { DatabaseSync } = require("node:sqlite"),
	{ Store, selectProfile } = require("../core/store.cjs");
function root(t) {
	const p = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "stats-storage-")));
	t.after(() => fs.rmSync(p, { recursive: true, force: true }));
	return p;
}
test("reopen retains identity settings and counters", (t) => {
	const p = root(t),
		s = new Store(p);
	s.saveSettings({ opacity: 0 });
	s.user({ id: "2", login: "two" });
	s.addCount("", "2", "messages", 7);
	const id = s.meta("identity");
	s.close();
	const next = new Store(p);
	assert.equal(next.meta("identity"), id);
	assert.equal(next.settings().opacity, 0);
	assert.equal(next.db.prepare("SELECT messages FROM counts").get().messages, 7);
	next.close();
});
test("renamed database is not replaced by an empty database", (t) => {
	const p = root(t),
		s = new Store(p);
	s.close();
	fs.renameSync(path.join(p, "stats.sqlite"), path.join(p, "my.sqlite"));
	assert.throws(() => new Store(p), /не найден/);
	assert.equal(fs.existsSync(path.join(p, "stats.sqlite")), false);
});
test("two nonempty databases require intervention", (t) => {
	const p = root(t),
		s = new Store(p);
	s.close();
	fs.copyFileSync(path.join(p, "stats.sqlite"), path.join(p, "older.db"));
	assert.throws(() => new Store(p), /несколько баз/);
});
test("orphan WAL cannot trigger an empty profile", (t) => {
	const p = root(t);
	fs.writeFileSync(path.join(p, "stats.sqlite-wal"), "preserve");
	assert.throws(() => new Store(p));
	assert.equal(fs.existsSync(path.join(p, "stats.sqlite")), false);
});
test("identity mismatch refuses database without replacing it", (t) => {
	const p = root(t),
		s = new Store(p);
	s.close();
	const before = fs.readFileSync(path.join(p, "stats.sqlite"));
	fs.writeFileSync(path.join(p, "profile-identity.json"), JSON.stringify({ id: "wrong" }));
	assert.throws(() => new Store(p), /Идентификатор/);
	assert.deepEqual(fs.readFileSync(path.join(p, "stats.sqlite")), before);
});
test("backup includes committed live WAL rows", (t) => {
	const p = root(t),
		s = new Store(p);
	s.user({ id: "2", login: "two" });
	s.addCount("", "2", "messages", 9);
	const backup = s.backup(),
		copy = new DatabaseSync(backup, { readOnly: true });
	assert.equal(copy.prepare("SELECT messages FROM counts").get().messages, 9);
	assert.equal(copy.prepare("PRAGMA quick_check").get().quick_check, "ok");
	copy.close();
	s.close();
});
test("corrupt database is not overwritten", (t) => {
	const p = root(t),
		file = path.join(p, "stats.sqlite");
	fs.writeFileSync(file, "not sqlite");
	assert.throws(() => new Store(p));
	assert.equal(fs.readFileSync(file, "utf8"), "not sqlite");
});
test("test profile cannot be the production profile or its child", (t) => {
	const p = root(t);
	assert.throws(() => selectProfile(p, true, p));
	assert.throws(() => selectProfile(p, true, path.join(p, "child")));
	assert.throws(() => selectProfile(p, true));
	assert.equal(selectProfile(p, false, "elsewhere"), p);
});
