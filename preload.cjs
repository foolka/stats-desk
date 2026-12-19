const { contextBridge, ipcRenderer } = require("electron");
const allowed = new Set([
	"state",
	"settings",
	"login",
	"openLogin",
	"cancelLogin",
	"logout",
	"refreshRoles",
	"changeRole",
	"roleDate",
	"ignoreWord",
	"showOverlay",
	"previewSummary",
	"toggleLiveSummary",
	"showFinale",
	"hideOverlay",
	"showStreaks",
	"hideStreaks",
	"commandRows",
	"showCommand",
	"hideCommand",
	"copyUrl",
	"preview",
	"obsAuto",
	"obsConnect",
	"obsDetect",
	"backup",
	"openProfile",
	"exportStats",
	"demo",
	"windowState",
	"windowMinimize",
	"windowMaximize",
	"windowClose",
	"windowTray",
	"taskbarStatus",
	"taskbarPin",
]);
contextBridge.exposeInMainWorld("desk", {
	call: (name, input) => {
		if (!allowed.has(name)) throw Error("Unknown action");
		return ipcRenderer.invoke("desk:" + name, input);
	},
	onChanged: (fn) => {
		const handler = () => fn();
		ipcRenderer.on("desk:changed", handler);
		return () => ipcRenderer.removeListener("desk:changed", handler);
	},
});
