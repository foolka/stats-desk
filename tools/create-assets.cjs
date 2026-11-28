const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
// Package the existing icon library locally; no CDN is needed at runtime.
async function main() {
	fs.mkdirSync(path.join(root, "ui/vendor"), { recursive: true });
	fs.copyFileSync(require.resolve("lucide/dist/umd/lucide.js"), path.join(root, "ui/vendor/lucide.js"));
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	try {
		const page = await browser.newPage({
			viewport: { width: 256, height: 256 },
			deviceScaleFactor: 1,
		});
		await page.setContent(
			'<html><body style="margin:0"><div style="width:256px;height:256px;display:grid;place-items:center;background:#286b5b;border-radius:36px;color:white"><i data-lucide="chart-no-axes-combined" style="width:164px;height:164px;stroke-width:1.6"></i></div></body></html>',
		);
		await page.addScriptTag({ path: path.join(root, "ui/vendor/lucide.js") });
		await page.evaluate(() => lucide.createIcons());
		const png = await page.screenshot({ omitBackground: true });
		fs.writeFileSync(path.join(root, "assets/icon.png"), png);
		const header = Buffer.alloc(22);
		header.writeUInt16LE(1, 2);
		header.writeUInt16LE(1, 4);
		header.writeUInt16LE(1, 10);
		header.writeUInt16LE(32, 12);
		header.writeUInt32LE(png.length, 14);
		header.writeUInt32LE(22, 18);
		fs.writeFileSync(path.join(root, "assets/icon.ico"), Buffer.concat([header, png]));
	} finally {
		await browser.close();
	}
}
main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
