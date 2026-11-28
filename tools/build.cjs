const { packager } = require("@electron/packager");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
async function main() {
	execFileSync(process.execPath, [path.join(root, "tools/styles.cjs")], {
		cwd: root,
		stdio: "inherit",
		windowsHide: true,
	});
	require("./build-taskbar.cjs").buildTaskbar();
	const [built] = await packager({
		dir: root,
		name: "StatsDesk",
		executableName: "StatsDesk",
		platform: "win32",
		arch: "x64",
		out: path.join(root, "release"),
		overwrite: true,
		asar: { unpack: "**/*.node" },
		prune: true,
		icon: path.join(root, "assets/icon.ico"),
		appVersion: require("../package.json").version,
		ignore: (file) => {
			const first = file.replace(/\\/g, "/").replace(/^\//, "").split("/")[0];
			return (
				!!first &&
				![
					"assets",
					"core",
					"data",
					"ui",
					"overlay",
					"node_modules",
					"main.cjs",
					"preload.cjs",
					"package.json",
					"twitch-client.json",
				].includes(first)
			);
		},
		win32metadata: { CompanyName: "FermionaPlay", FileDescription: "Stats Desk", ProductName: "Stats Desk" },
	});
	for (const file of ["README.md", "LICENSE", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md"])
		fs.copyFileSync(path.join(root, file), path.join(built, file));
	fs.copyFileSync(path.join(root, "assets/icon.ico"), path.join(built, "resources/app.ico"));
	fs.cpSync(path.join(root, "docs"), path.join(built, "docs"), { recursive: true });
	console.log(built);
}
main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
