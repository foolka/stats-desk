const { test } = require("node:test"),
	assert = require("node:assert/strict");
const { captureDeliveries, Twitch } = require("../core/twitch.cjs");
test("pinned Twurple adapter preserves notification ID and normal dispatch", async () => {
	const { EventSubWsListener } = await import("@twurple/eventsub-ws");
	assert.equal(typeof EventSubWsListener.prototype._handleSingleEventPayload, "function");
	const calls = [],
		sub = {},
		listener = {
			_handleSingleEventPayload(...args) {
				calls.push(args);
			},
		};
	captureDeliveries(listener, new Map([[sub, "channel.raid"]]), (...args) => calls.push(args));
	listener._handleSingleEventPayload(sub, { viewers: 5 }, "delivery-id");
	assert.deepEqual(calls[0], ["channel.raid", { viewers: 5 }, "delivery-id"]);
	assert.equal(calls[1][2], "delivery-id");
});
test("pagination combines every page", async () => {
	const page = Twitch.prototype.pages;
	let n = 0;
	const rows = await page.call({}, async (after) => {
		n++;
		return after ? { data: [2], cursor: null } : { data: [1], cursor: "next" };
	});
	assert.deepEqual(rows, [1, 2]);
	assert.equal(n, 2);
});
test("pagination failure never returns a partial snapshot", async () => {
	await assert.rejects(() =>
		Twitch.prototype.pages.call({}, async (after) => {
			if (after) throw Error("offline");
			return { data: [1], cursor: "next" };
		}),
	);
});
test("repeated pagination cursors are rejected", async () => {
	await assert.rejects(
		() => Twitch.prototype.pages.call({}, async () => ({ data: [1], cursor: "loop" })),
		/Повтор/,
	);
});
test("role changes require explicit confirmation before network calls", async () => {
	await assert.rejects(
		() =>
			Twitch.prototype.changeRole.call(
				{ api: {}, auth: { saved: {} } },
				{ login: "someone", role: "vip", active: true },
			),
		/Подтвердите/,
	);
});
