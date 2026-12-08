const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../core/store.cjs');
const { Engine } = require('../core/engine.cjs');
const { fetchFollowers } = require('../core/followers.cjs');

function setup(t) {
	const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'stats-follow-')));
	const store = new Store(root), engine = new Engine(store);
	engine.bind({ id: 'owner', login: 'owner' });
	t.after(() => { store.close(); fs.rmSync(root, { recursive: true, force: true }); });
	return { store, engine, track: engine.followers };
}
const user = { id: 'viewer', login: 'viewer', name: 'Viewer', followed: 1000 };

test('baseline creates no invented history; two complete absences record unfollow then refollow', t => {
	const { track } = setup(t);
	track.snapshot([user], 2000, 2100); assert.equal(track.report().length, 0);
	track.snapshot([], 3000, 3100); assert.equal(track.report().length, 0);
	track.snapshot([], 4000, 4100);
	assert.equal(track.report()[0].kind, 'unfollow');
	assert.equal(track.report()[0].since, 2100); assert.equal(track.report()[0].exact, 0);
	track.follow(user, 5000, 5010);
	assert.deepEqual(track.report().map(x => x.kind), ['refollow', 'unfollow']);
	track.snapshot([], 6000, 6100); track.snapshot([], 7000, 7100);
	assert.deepEqual(track.report().map(x => x.kind), ['unfollow', 'refollow', 'unfollow']);
});

test('changed follow date preserves an inferred unfollow/refollow even between polls', t => {
	const { track } = setup(t); track.snapshot([user], 2000, 2100);
	track.snapshot([{ ...user, followed: 4000 }], 5000, 5100);
	assert.deepEqual(track.report().map(x => [x.kind, x.exact]), [['refollow', 1], ['unfollow', 0]]);
	track.snapshot([{ ...user, followed: 4000 }], 6000, 6100);
	track.follow(user, 4000, 6200);
	assert.equal(track.report().length, 2);
});

test('follow events received during pagination cannot be removed by a stale snapshot', t => {
	const { track } = setup(t);
	track.follow(user, 3000, 3100);
	track.snapshot([], 2000, 4000);
	track.snapshot([], 4100, 4200);
	assert.equal(track.report().length, 1);
	track.snapshot([ { ...user, followed: 3000 } ], 5000, 5100);
	assert.equal(track.report().length, 1);
});

test('invalid snapshots roll back all changes and history survives engine restart', t => {
	const { track, store } = setup(t); track.snapshot([user], 2000, 2100);
	assert.throws(() => track.snapshot([{ ...user, followed: 3000 }, { id: 'invalid', followed: NaN }], 4000, 4100));
	assert.equal(track.report().length, 0);
	track.follow(user, 5000, 5100);
	assert.equal(new Engine(store).followers.report().length, 2);
	assert.equal(store.meta('followerSnapshotAt'), 2100);
});

test('real event ingestion is idempotent and preserves both return and original follow', t => {
	const { engine } = setup(t);
	const event = { broadcaster_user_id: 'owner', user_id: user.id, user_login: user.login, user_name: user.name, followed_at: new Date(1000).toISOString() };
	engine.ingest('channel.follow', event, 'first', 1010);
	engine.ingest('channel.follow', event, 'duplicate', 1020);
	engine.ingest('channel.follow', { ...event, followed_at: new Date(5000).toISOString() }, 'returned', 5010);
	assert.deepEqual(engine.report().followerChanges.map(x => x.kind), ['refollow', 'unfollow', 'follow']);
	assert.equal(engine.report().totals.followers, 2);
});

test('pagination rejects incomplete, repeated, changing and total-only responses', async () => {
	const row = { userId: '1', userName: 'one', userDisplayName: 'One', followDate: new Date(1000) };
	assert.equal((await fetchFollowers(async () => ({ data: [row], total: 1 }))).length, 1);
	for (const response of [ { data: [], total: 1 }, { data: [row, row], total: 2 }, { data: [], total: 0, cursor: 'next' } ]) {
		await assert.rejects(fetchFollowers(async () => response));
	}
	let page = 0;
	await assert.rejects(fetchFollowers(async () => ++page === 1 ? { data: [row], total: 2, cursor: 'next' } : { data: [], total: 1 }));
});
