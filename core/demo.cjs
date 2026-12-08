const { randomUUID } = require("node:crypto");
// Demo fixtures are admitted only into an explicitly isolated test profile.
function seedDemo(engine, allowed) {
	if (!allowed) throw Error("Демонстрационные данные запрещены в рабочей базе.");
	if (engine.sessions().length) return;
	const store = engine.store,
		owner = { id: "100", login: "demo_channel" },
		start = Date.now() - 4 * 3600000;
	engine.bind(owner);
	const names = [
		"NeonPlayer",
		"LemonQuest",
		"PixelAlice",
		"RetroWave",
		"MintFox",
		"CoffeeMage",
		"Luna",
		"MaxCombo",
		"SilentHero",
		"ArcadeDream",
		"VelvetSky",
		"TeaTime",
	];
	const words = [
		"атмосфера",
		"саундтрек",
		"выживание",
		"победа",
		"космос",
		"персонаж",
		"приключение",
		"ностальгия",
	];
	store.transaction(() => {
		for (let s = 2; s >= 0; s--) {
			const at = start - s * 86400000;
			engine.online(
				{
					id: "demo-stream-" + s,
					started: at,
					title: ["Вечер приключений", "Ретро и разговоры", "Кооперативный марафон"][s],
				},
				at,
			);
			for (let n = 0; n < names.length; n++) {
				const u = { id: String(200 + n), login: names[n].toLowerCase(), name: names[n] };
				store.user(u, at);
				engine.ingest("channel.chat.notification", {
					broadcaster_user_id: owner.id,
					chatter_user_id: u.id,
					chatter_user_login: u.login,
					chatter_user_name: u.name,
					notice_type: "watch_streak",
					watch_streak: { streak_count: 60 - n * 4 - s },
				}, randomUUID(), at);
				store.addCount(engine.current.sessionId, u.id, "messages", 23 + (11 - n) * 17 + s * 13);
				store.addCount(engine.current.sessionId, u.id, "presence", 1800 + (11 - n) * 430);
				for (let k = 0; k < 8 + n; k++)
					store.addTerm(engine.current.sessionId, "word", words[n % words.length], words[n % words.length]);
				for (let k = 0; k < 4 + n; k++)
					store.addTerm(
						engine.current.sessionId,
						"emote",
						"demo:" + (n % 5),
						["Kappa", "PogChamp", "HeyGuys", "LUL", "CoolCat"][n % 5],
					);
				if (n < 5)
					engine.ingest(
						"channel.follow",
						{
							broadcaster_user_id: "100",
							user_id: u.id,
							user_login: u.login,
							user_name: u.name,
							followed_at: new Date(at + n * 100000).toISOString(),
						},
						randomUUID(),
						at + n * 100000,
					);
				if (n < 4)
					engine.ingest(
						"channel.subscription.gift",
						{
							broadcaster_user_id: "100",
							user_id: u.id,
							user_login: u.login,
							user_name: u.name,
							total: 5 + n * 3,
							tier: "1000",
							is_anonymous: false,
						},
						randomUUID(),
						at + 800000,
					);
				if (n < 3)
					engine.ingest(
						"channel.raid",
						{
							from_broadcaster_user_id: u.id,
							from_broadcaster_user_login: u.login,
							from_broadcaster_user_name: u.name,
							to_broadcaster_user_id: "100",
							to_broadcaster_user_login: "demo_channel",
							to_broadcaster_user_name: "Demo",
							viewers: 25 + n * 42,
						},
						randomUUID(),
						at + 1200000,
					);
			}
			engine.ingest(
				"channel.raid",
				{
					from_broadcaster_user_id: "100",
					to_broadcaster_user_id: "205",
					to_broadcaster_user_login: "coffeemage",
					to_broadcaster_user_name: "CoffeeMage",
					viewers: 57 + s * 12,
				},
				randomUUID(),
				at + 7000000,
			);
			engine.offline(at + 7200000);
		}
		engine.role("200", "vip", true, start - 86400000 * 30, "manual");
		engine.role("201", "moderator", true, start - 86400000 * 90, "manual");
		engine.role("202", "vip", true, start, "snapshot");
	});
}
module.exports = { seedDemo };
