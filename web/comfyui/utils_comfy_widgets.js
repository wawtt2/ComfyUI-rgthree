import { app } from "../../scripts/app.js";
let cachedWidgets = null;
export function getComfyWidgets() {
    var _a, _b;
    if (cachedWidgets) {
        return cachedWidgets;
    }
    const comfyApiWidgets = (_b = (_a = globalThis.comfyAPI) === null || _a === void 0 ? void 0 : _a.widgets) === null || _b === void 0 ? void 0 : _b.ComfyWidgets;
    if (comfyApiWidgets === null || comfyApiWidgets === void 0 ? void 0 : comfyApiWidgets.STRING) {
        cachedWidgets = comfyApiWidgets;
        return cachedWidgets;
    }
    const appWidgets = app.widgets;
    if (appWidgets === null || appWidgets === void 0 ? void 0 : appWidgets.STRING) {
        cachedWidgets = appWidgets;
        return cachedWidgets;
    }
    throw new Error("Could not locate ComfyUI's ComfyWidgets registry.");
}
