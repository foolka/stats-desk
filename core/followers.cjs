// Twitch has follow events, but no unfollow event: absence needs complete snapshots.
class Followers {
	constructor(store, sessionFor) {
		this.store = store;
		this.sessionFor = sessionFor;
		store.db.exec(`
			CREATE TABLE IF NOT EXISTS follower_state(user_id TEXT PRIMARY KEY,active INTEGER NOT NULL,followed INTEGER NOT NULL,last_seen INTEGER NOT NULL,missing_since INTEGER,updated INTEGER NOT NULL);
			CREATE TABLE IF NOT EXISTS follower_changes(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL,kind TEXT NOT NULL,at INTEGER NOT NULL,detected INTEGER NOT NULL,since INTEGER,exact INTEGER NOT NULL,session_id TEXT NOT NULL);
			CREATE INDEX IF NOT EXISTS follower_changes_time ON follower_changes(at);
		`);
	}
	change(id, kind, at, detected, since, exact) {
		this.store.db.prepare('INSERT INTO follower_changes(user_id,kind,at,detected,since,exact,session_id) VALUES(?,?,?,?,?,?,?)')
			.run(id, kind, at, detected, since, exact ? 1 : 0, this.sessionFor("follow", at));
	}
	// A newer follow date proves a return even when no absent snapshot was captured.
	follow(user, followed, detected, { baseline = false, snapshot = false } = {}) {
		if (!user?.id || !Number.isFinite(followed) || followed <= 0 || followed > detected + 60000) throw Error("Некорректная запись фолловера");
		const db = this.store.db, old = db.prepare('SELECT * FROM follower_state WHERE user_id=?').get(user.id);
		if (old && (followed < old.followed || (!snapshot && followed === old.followed))) return;
		this.store.user(user, detected);
		const returned = old && followed > old.followed;
		if (returned && old.active) this.change(user.id, 'unfollow', followed, detected, Math.min(old.last_seen, followed), false);
		if (returned || (old && !old.active)) this.change(user.id, 'refollow', returned ? followed : detected, detected, null, !!returned);
		else if (!old && !baseline) this.change(user.id, 'follow', followed, detected, null, true);
		db.prepare('INSERT INTO follower_state VALUES(?,1,?,?,NULL,?) ON CONFLICT(user_id) DO UPDATE SET active=1,followed=excluded.followed,last_seen=MAX(follower_state.last_seen,excluded.last_seen),missing_since=NULL,updated=excluded.updated')
			.run(user.id, followed, detected, detected);
	}
	// Call only after every page was validated; events arriving during a scan win.
	snapshot(rows, started, ended) {
		if (!Array.isArray(rows) || !Number.isFinite(started) || ended < started || new Set(rows.map(u => u.id)).size !== rows.length) throw Error("Неполный список фолловеров");
		this.store.transaction(() => {
			const baseline = !this.store.meta('followerSnapshotAt');
			const present = new Set(rows.map(u => u.id));
			for (const row of rows) {
				const old = this.store.db.prepare('SELECT * FROM follower_state WHERE user_id=?').get(row.id);
				if (old?.updated > started) continue;
				this.follow(row, row.followed, ended, { baseline, snapshot: true });
			}
			for (const old of this.store.db.prepare('SELECT * FROM follower_state WHERE active=1').all()) {
				if (present.has(old.user_id) || old.updated > started) continue;
				if (old.missing_since === null) this.store.db.prepare('UPDATE follower_state SET missing_since=? WHERE user_id=?').run(ended, old.user_id);
				else if (old.missing_since < started) {
					this.change(old.user_id, 'unfollow', ended, ended, old.last_seen, false);
					this.store.db.prepare('UPDATE follower_state SET active=0,updated=? WHERE user_id=?').run(ended, old.user_id);
				}
			}
			this.store.setMeta('followerSnapshotAt', ended);
		});
	}
	report(q = {}) {
		const clauses = [], args = [];
		if (q.sessionId && q.sessionId !== 'all') { clauses.push('e.session_id=?'); args.push(q.sessionId); }
		else {
			if (q.from) { clauses.push('e.at>=?'); args.push(Date.parse(q.from + 'T00:00:00')); }
			if (q.to) { clauses.push('e.at<=?'); args.push(Date.parse(q.to + 'T23:59:59.999')); }
		}
		return this.store.db.prepare(`SELECT e.*,u.login,u.name,u.avatar,s.active FROM follower_changes e JOIN users u ON u.id=e.user_id JOIN follower_state s ON s.user_id=e.user_id ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY e.at DESC,e.id DESC LIMIT 10000`).all(...args);
	}
}

// Reject total-only permission responses, duplicate pages and changing totals.
async function fetchFollowers(fetchPage) {
	const rows = [], ids = new Set(), cursors = new Set();
	let after, total;
	for (let page = 0; page < 10000; page++) {
		const result = await fetchPage(after);
		if (!Array.isArray(result.data) || !Number.isSafeInteger(result.total) || result.total < 0 || (total !== undefined && result.total !== total)) throw Error('Список фолловеров изменился во время проверки');
		total = result.total;
		for (const u of result.data) {
			const followed = u.followDate?.getTime();
			if (!u.userId || ids.has(u.userId) || !Number.isFinite(followed)) throw Error('Неполный список фолловеров');
			ids.add(u.userId); rows.push({ id: u.userId, login: u.userName, name: u.userDisplayName, followed });
		}
		if (!result.cursor) {
			if (rows.length !== total) throw Error('Неполный список фолловеров или нет доступа');
			return rows;
		}
		if (!result.data.length || cursors.has(result.cursor)) throw Error('Неполная страница фолловеров');
		cursors.add(result.cursor); after = result.cursor;
	}
	throw Error('Список фолловеров превышает предел проверки');
}
module.exports = { Followers, fetchFollowers };
