const { loadSdk } = require("./twitch-auth.cjs");
const { safeAvatar } = require("./engine.cjs");
const { fetchFollowers } = require("./followers.cjs");
const user = (u) => ({
	id: u.userId || u.id,
	login: u.userName || u.name,
	name: u.userDisplayName || u.displayName,
});
// Twurple 8.2 does not expose delivery IDs on typed gift/raid events. Keep this
// version-pinned adapter at the transport boundary for durable deduplication.
function captureDeliveries(listener, mapping, receive) {
	if (typeof listener._handleSingleEventPayload !== "function")
		throw Error("Несовместимая версия EventSub");
	const original = listener._handleSingleEventPayload.bind(listener);
	listener._handleSingleEventPayload = (subscription, payload, id) => {
		const type = mapping.get(subscription);
		if (type) receive(type, payload, id);
		return original(subscription, payload, id);
	};
}
class Twitch {
	constructor({
		auth,
		engine,
		changed = () => {},
		sdk = loadSdk,
		test = false,
	}) {
		Object.assign(this, { auth, engine, changed, sdk, test });
		this.generation = 0;
		this.status = "Не подключён";
		this.subscriptions = {};
		this.lastPoll = 0;
		this.lastRoles = 0;
		this.lastAvatars = 0;
		this.lastFollowers = 0;
		auth.on("authorized", () => {
			this.stop();
			if (!test) void this.tick();
		});
		auth.on("expired", () => this.stop());
		auth.on("retry", () => this.stop());
		if (!test) {
			this.timer = setInterval(() => void this.tick(), 15000);
			this.timer.unref();
		}
	}
	set(text) {
		this.status = text;
		this.changed();
	}
	stop() {
		this.generation++;
		this.listener?.stop();
		this.listener = null;
		this.api = null;
		this.engine.disconnect();
		this.lastFollowers = 0;
		this.lastPoll = 0;
		this.lastRoles = 0;
		this.subscriptions = {};
		this.set("Не подключён");
	}
	async tick() {
		if (
			this.test ||
			this.busy ||
			!this.auth.saved ||
			this.auth.invalid ||
			!this.engine.store.settings().collect
		)
			return;
		this.busy = true;
		const gen = this.generation,
			current = () => gen === this.generation;
		try {
			await this.auth.validate();
			if (!current()) return;
			if (!this.listener) {
				const sdk = await this.sdk(),
					provider = await this.auth.getProvider();
				if (!current()) return;
				const owner = this.auth.saved.user;
				this.engine.bind(owner);
				const api = (this.api = new sdk.ApiClient({
					authProvider: provider,
					logger: { minLevel: "error" },
				}));
				const listener = (this.listener = new sdk.EventSubWsListener({
					apiClient: api,
					logger: { minLevel: "error" },
				}));
				const mapping = new Map();
				this.set("Подключение Twitch");
				this.pending = [];
				this.ready = false;
				this.since = Date.now();
				captureDeliveries(listener, mapping, (type, payload, id) => {
					if (!current()) return;
					try {
						if (!this.ready) {
							if (this.pending.length >= 2000)
								throw Error("Слишком много событий до синхронизации эфира");
							this.pending.push({ type, payload, id, at: Date.now() });
							return;
						}
						this.engine.ingest(type, payload, id);
					} catch {
						this.set("Ошибка записи статистики. Проверьте диск и базу.");
					}
				});
				listener.onSubscriptionCreateSuccess((sub) => {
					if (current()) {
						this.subscriptions[mapping.get(sub)] = "ok";
						this.set("Twitch подключён");
					}
				});
				listener.onSubscriptionCreateFailure((sub, error) => {
					if (current()) {
						this.subscriptions[mapping.get(sub)] = "error";
						this.engine.store.log("Не подключён источник событий", {
							type: mapping.get(sub),
							status: error.statusCode || null,
						});
						this.changed();
					}
				});
				listener.onUserSocketDisconnect(() => {
					if (current()) {
						this.ready = false;
						this.pending = [];
						this.engine.disconnect();
						this.lastPoll = 0;
						this.since = Date.now();
						this.set("Переподключение Twitch");
					}
				});
				listener.onRevoke(() => {
					if (current()) {
						this.stop();
						this.auth.invalidate("Права Twitch отозваны. Войдите снова.");
					}
				});
				const add = (type, method, ...args) => {
					const sub = listener[method](...args, () => {});
					mapping.set(sub, type);
					this.subscriptions[type] = "pending";
				};
				add("channel.chat.message", "onChannelChatMessage", owner.id, owner.id);
				add("channel.chat.notification", "onChannelChatNotification", owner.id, owner.id);
				add("stream.online", "onStreamOnline", owner.id);
				add("stream.offline", "onStreamOffline", owner.id);
				add("channel.follow", "onChannelFollow", owner.id, owner.id);
				add("channel.subscription.gift", "onChannelSubscriptionGift", owner.id);
				add("channel.raid", "onChannelRaidTo", owner.id);
				add("channel.raid", "onChannelRaidFrom", owner.id);
				add("channel.vip.add", "onChannelVipAdd", owner.id);
				add("channel.vip.remove", "onChannelVipRemove", owner.id);
				add("channel.moderator.add", "onChannelModeratorAdd", owner.id);
				add("channel.moderator.remove", "onChannelModeratorRemove", owner.id);
				listener.start();
			}
			const api = this.api,
				uid = this.auth.saved.user.id;
			if (Date.now() - this.lastPoll >= 30000) {
				const requestedAt = Date.now();
				const stream = await api.asUser(uid, (ctx) =>
					ctx.streams.getStreamByUserId(uid),
				);
				if (!current()) return;
				if (stream)
					this.engine.online({
						id: stream.id,
						started: stream.startDate.getTime(),
						title: stream.title,
					});
				else this.engine.offline(Date.now(), this.ready);
				this.lastPoll = Date.now();
				this.ready = true;
				for (const e of this.pending.splice(0)) {
					// The REST snapshot supersedes lifecycle events queued before its request.
					if (e.type.startsWith("stream.") && e.at <= requestedAt)
						this.engine.store.claim(e.id, e.at);
					else this.engine.ingest(e.type, e.payload, e.id, e.at);
				}
			}
			if (
				this.engine.current &&
				this.ready &&
				Date.now() - (this.lastChatters || 0) >= 60000
			) {
				try {
					const list = await this.pages((after) =>
						api.asUser(uid, (ctx) =>
							ctx.chat.getChatters(uid, { limit: 1000, after }),
						),
					);
					if (!current()) return;
					this.engine.presence(list.map(user));
				} catch {
					this.engine.resetPresence();
					this.engine.store.log("Список чата недоступен; время не начислено");
				}
				this.lastChatters = Date.now();
			}
			if (Date.now() - this.lastFollowers >= 300000) {
				try { await this.refreshFollowers(); }
				catch { this.engine.store.log("Сверка фолловеров не завершена; отписки не начислены"); }
				if (!current()) return;
				this.lastFollowers = Date.now();
			}
			if (Date.now() - this.lastRoles > 300000) {
				try {
					await this.refreshRoles();
				} catch {
					this.lastRoles = Date.now() - 240000;
					this.engine.store.log("Списки ролей временно недоступны");
				}
				if (!current()) return;
			}
			if (Date.now() - this.lastAvatars > 60000) {
				try {
					await this.avatars();
				} catch {
					this.engine.store.log("Аватарки временно недоступны");
				}
			}
		} catch {
			if (current()) {
				this.engine.disconnect();
				this.set("Twitch недоступен; пропуск сбора не засчитывается");
				if (Date.now() - this.since > 120000) this.stop();
			}
		} finally {
			this.busy = false;
		}
	}
	async pages(fetch) {
		let after;
		const seen = new Set(),
			out = [];
		for (let i = 0; i < 500; i++) {
			const result = await fetch(after);
			out.push(...result.data);
			if (!result.cursor || !result.data.length) return out;
			if (seen.has(result.cursor)) throw Error("Повтор страницы Twitch");
			seen.add(result.cursor);
			after = result.cursor;
		}
		throw Error("Неполный список Twitch; снимок не применён");
	}
	async refreshRoles() {
		if (!this.api || !this.auth.saved)
			throw Error("Сначала подключите Twitch.");
		const gen = this.generation,
			uid = this.auth.saved.user.id,
			api = this.api;
		for (const role of ["vip", "moderator"]) {
			const requestedAt = Date.now();
			const rows = await this.pages((after) =>
				api.asUser(uid, (ctx) =>
					role === "vip"
						? ctx.channels.getVips(uid, { limit: 100, after })
						: ctx.moderation.getModerators(uid, { limit: 100, after }),
				),
			);
			if (gen !== this.generation) return;
			this.engine.syncRoles(role, rows.map(user), requestedAt);
		}
		this.lastRoles = Date.now();
		this.changed();
	}
	// A partial or stale scan never changes follower membership.
	async refreshFollowers() {
		if (!this.api || !this.auth.saved) throw Error("Сначала подключите Twitch.");
		const gen = this.generation, uid = this.auth.saved.user.id, api = this.api, started = Date.now();
		const rows = await fetchFollowers(after => api.asUser(uid, ctx => ctx.channels.getChannelFollowers(uid, undefined, { limit: 100, after })));
		if (gen !== this.generation || uid !== this.auth.saved?.user.id || api !== this.api) return;
		this.engine.followers.snapshot(rows, started, Date.now());
		this.changed();
	}
	async avatars() {
		const gen = this.generation,
			uid = this.auth.saved.user.id;
		const rows = this.engine.store.db
			.prepare(
				"SELECT id FROM users WHERE id NOT IN ('anonymous') AND avatar_at<? ORDER BY avatar_at,last_seen DESC LIMIT 100",
			)
			.all(Date.now() - 86400000);
		this.lastAvatars = Date.now();
		if (!rows.length) return;
		const found = await this.api.asUser(uid, (ctx) =>
			ctx.users.getUsersByIds(rows.map((u) => u.id)),
		);
		if (gen !== this.generation) return;
		this.engine.store.transaction(() => {
			for (const u of found)
				this.engine.store.db
					.prepare("UPDATE users SET avatar=?,avatar_at=? WHERE id=?")
					.run(safeAvatar(u.profilePictureUrl), Date.now(), u.id);
		});
		this.changed();
	}
	async changeRole({ login, role, active, confirmed }) {
		if (this.test || !this.api || !this.auth.saved)
			throw Error("Сначала подключите Twitch.");
		if (
			!confirmed ||
			!["vip", "moderator"].includes(role) ||
			typeof active !== "boolean" ||
			!/^[a-z0-9_]{1,25}$/i.test(String(login).replace(/^@/, ""))
		)
			throw Error("Подтвердите корректное изменение роли.");
		if (this.changingRole)
			throw Error("Дождитесь завершения предыдущего изменения.");
		this.changingRole = true;
		try {
			const gen = this.generation,
				uid = this.auth.saved.user.id,
				api = this.api;
			const target = await api.asUser(uid, (ctx) =>
				ctx.users.getUserByName(login.replace(/^@/, "").toLowerCase()),
			);
			if (!target) throw Error("Пользователь не найден.");
			if (gen !== this.generation) throw Error("Подключение изменилось.");
			await api.asUser(uid, (ctx) =>
				role === "vip"
					? active
						? ctx.channels.addVip(uid, target.id)
						: ctx.channels.removeVip(uid, target.id)
					: active
						? ctx.moderation.addModerator(uid, target.id)
						: ctx.moderation.removeModerator(uid, target.id),
			);
			if (gen !== this.generation) return;
			this.engine.store.user(user(target));
			this.engine.role(target.id, role, active, Date.now(), "app");
			this.changed();
		} catch (e) {
			if (e.statusCode === 409) throw Error("Нет свободных мест VIP.");
			if (e.statusCode === 422)
				throw Error(
					"Роль уже выдана, конфликтует с другой ролью или достигнут лимит Twitch. Сначала обновите список.",
				);
			if ([401, 403].includes(e.statusCode))
				throw Error(
					"Нет разрешения на управление ролями. Войдите владельцем канала заново.",
				);
			if (e.statusCode)
				throw Error(
					"Twitch не подтвердил изменение роли. Обновите список перед повтором.",
				);
			throw e;
		} finally {
			this.changingRole = false;
		}
	}
	close() {
		clearInterval(this.timer);
		this.stop();
	}
}
module.exports = { Twitch, captureDeliveries, user };
