const DEFAULT_WORDS =
	"и в во на не но а да нет из у по до за к ко от об о с со для без над под при про же бы ли то это этот эта эти там тут вот как так что кто где когда зачем почему если или либо тоже еще ещё уже только очень просто вообще типа ну блин давай ладно ага угу ок оки хорошо привет прив приветик здравствуйте здрасте хай хей пока поки до свидания спасибо спс пожалуйста пж всем всемушки утро вечер день добрый доброго спокойной ночи я ты он она оно мы вы они мне меня тебе тебя ему ей нам вам них мой твой наш ваш его её их был была были быть есть будет будут все всё какой какая какие который такая такое такой чем чтобы потому ведь даже опять снова сейчас сегодня вчера завтра здрастє привіт бувай дякую будь ласка це цей ця ці тут там як що хто де коли навіщо чому але так ні та або для без із від до над під при про вже ще дуже просто взагалі всім добрий вечір ранок день the a an and or but of in on at to for from with without by is are was were be been it its this that these those i you he she we they me my your our their his her hello hi hey bye goodbye thanks thank please okay ok yes no lol lmao xd kek".split(
		/\s+/u,
	);
const tracking = require("./commands.cjs");
const BOTS = ["streamelements", "streamlabs", "nightbot", "moobot", "wizebot", "fossabot", "sery_bot"];
const BLOCKS = [
	"summary",
	"messages",
	"presence",
	"words",
	"emotes",
	"raidsIn",
	"followers",
	"gifts",
];
// Normalize editable settings without changing zero into a hidden default.
function settings(v = {}) {
	const num = (key, fallback, min, max) =>
		Math.max(min, Math.min(max, Number.isFinite(Number(v[key])) ? Number(v[key]) : fallback));
	const color = (key, fallback) => (/^#[a-f0-9]{6}$/i.test(v[key] || "") ? v[key] : fallback);
	const streaks = require("../overlay/streaks.js").settings(v.streaks);
	const commands = tracking.rules(v.commands, streaks);
	const commandBlocks = tracking.blocks(v.commandBlocks);
	const available = [...BLOCKS, ...commandBlocks.map(block => tracking.key(block.trigger))];
	for (const block of commandBlocks) {
		if (block.trigger === streaks.command || commands.some(c => c.board.command === block.trigger))
			throw Error("В итогах нужна исходная команда, а не команда показа топа: " + block.trigger);
	}
	return {
		clientId: String(v.clientId ?? "abxnqlpwx7tme5a0n8hyc5xsezl876").trim(),
		collect: v.collect !== false,
		closeToTray: v.closeToTray === true,
		vipCapacity: v.vipCapacity !== null && v.vipCapacity !== undefined && String(v.vipCapacity).trim() !== "" && Number.isInteger(Number(v.vipCapacity)) && Number(v.vipCapacity) >= 0 && Number(v.vipCapacity) <= 1000 ? Number(v.vipCapacity) : null,
		stopwords: String(v.stopwords ?? DEFAULT_WORDS.join(", ")).slice(0, 12000),
		excluded: String(v.excluded ?? BOTS.join(", ")).slice(0, 4000),
		accent: color("accent", "#78dec5"),
		background: color("background", "#182320"),
		opacity: num("opacity", 90, 0, 100),
		dimOpacity: num("dimOpacity", 65, 0, 100),
		streaks, commands, commandBlocks,
		fontSize: num("fontSize", 32, 20, 48),
		summaryWidth: num("summaryWidth", 82, 55, 94),
		summaryTemplate: require("../overlay/templates.js").settings(v.summaryTemplate),
		finale: require("../overlay/finale.js").settings(v.finale),
		blocks: Array.isArray(v.blocks) ? available.filter((k) => v.blocks.includes(k)) : [...BLOCKS],
		blockOrder: [...new Set([...(Array.isArray(v.blockOrder) ? v.blockOrder : []), ...available])]
			.filter((k) => available.includes(k)),
		hideCommands: v.hideCommands !== false,
	};
}
module.exports = { settings, BLOCKS, BOTS };
