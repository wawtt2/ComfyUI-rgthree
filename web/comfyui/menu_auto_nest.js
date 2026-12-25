import { app } from "../../scripts/app.js";
import { rgthree } from "./rgthree.js";
import { SERVICE as CONFIG_SERVICE } from "./services/config_service.js";
const SPECIAL_ENTRIES = [/^(CHOOSE|NONE|DISABLE|OPEN)(\s|$)/i, /^\p{Extended_Pictographic}/gu];
app.registerExtension({
    name: "rgthree.ContextMenuAutoNest",
    async setup() {
        const logger = rgthree.newLogSession("[ContextMenuAutoNest]");
        const existingContextMenu = LiteGraph.ContextMenu;
        class RgthreeContextMenu extends existingContextMenu {
            constructor(values = [], options = {}) {
                var _a, _b, _c, _d, _e, _f, _g, _h, _j;
                let menuValues = Array.isArray(values) ? [...values] : values != null ? [values] : [];
                const menuOptions = { ...(options || {}) };
                const threshold = CONFIG_SERVICE.getConfigValue("features.menu_auto_nest.threshold", 20);
                const enabled = CONFIG_SERVICE.getConfigValue("features.menu_auto_nest.subdirs", false);
                let incompatible = !enabled || !!((_a = menuOptions === null || menuOptions === void 0 ? void 0 : menuOptions.extra) === null || _a === void 0 ? void 0 : _a.rgthree_doNotNest);
                if (!incompatible) {
                    if (menuValues.length <= threshold) {
                        incompatible = `Skipping context menu auto nesting b/c threshold is not met (${threshold})`;
                    }
                    if (!((_c = (_b = menuOptions.parentMenu) === null || _b === void 0 ? void 0 : _b.options) === null || _c === void 0 ? void 0 : _c.rgthree_originalCallback)) {
                        if (!(menuOptions === null || menuOptions === void 0 ? void 0 : menuOptions.callback)) {
                            incompatible = `Skipping context menu auto nesting b/c a callback was expected.`;
                        }
                        else if (menuValues.some((i) => i != null && typeof i !== "string" && typeof i !== "object")) {
                            incompatible = `Skipping context menu auto nesting b/c not all values were strings.`;
                        }
                    }
                }
                if (incompatible) {
                    if (enabled) {
                        const [n, v] = logger.infoParts("Skipping context menu auto nesting for incompatible menu.");
                        (_d = console[n]) === null || _d === void 0 ? void 0 : _d.call(console, ...v);
                    }
                    super(menuValues, menuOptions);
                    return;
                }
                const folders = {};
                const specialOps = [];
                const folderless = [];
                for (const value of menuValues) {
                    if (value == null || (typeof value === "object" && !value.content)) {
                        if (value == null || typeof value !== "string") {
                            folderless.push(value);
                            continue;
                        }
                    }
                    const newValue = typeof value === "string" ? { content: value } : Object.assign({}, value);
                    newValue.rgthree_originalValue =
                        value.rgthree_originalValue || value;
                    const valueContent = newValue.content || "";
                    if (typeof valueContent !== "string" || !valueContent) {
                        folderless.push(newValue);
                        continue;
                    }
                    const splitBy = valueContent.indexOf("/") > -1 ? "/" : "\\";
                    const valueSplit = valueContent.split(splitBy);
                    if (valueSplit.length > 1) {
                        const key = valueSplit.shift();
                        newValue.content = valueSplit.join(splitBy);
                        folders[key] = folders[key] || [];
                        folders[key].push(newValue);
                    }
                    else if (SPECIAL_ENTRIES.some((r) => r.test(valueContent))) {
                        specialOps.push(newValue);
                    }
                    else {
                        folderless.push(newValue);
                    }
                }
                const foldersCount = Object.values(folders).length;
                if (foldersCount > 0) {
                    menuOptions.rgthree_originalCallback =
                        menuOptions.rgthree_originalCallback ||
                            ((_f = (_e = menuOptions.parentMenu) === null || _e === void 0 ? void 0 : _e.options) === null || _f === void 0 ? void 0 : _f.rgthree_originalCallback) ||
                            menuOptions.callback;
                    const oldCallback = menuOptions.rgthree_originalCallback;
                    menuOptions.callback = undefined;
                    const newCallback = function (item, cbOptions, event, parentMenu, nodeOrExtra) {
                        if (typeof oldCallback !== "function")
                            return;
                        const originalItem = item != null && typeof item === "object" && item.rgthree_originalValue !== undefined
                            ? item.rgthree_originalValue
                            : item;
                        return oldCallback(originalItem, cbOptions, event, undefined, nodeOrExtra);
                    };
                    const [n, v] = logger.infoParts(`Nested folders found (${foldersCount}).`);
                    (_g = console[n]) === null || _g === void 0 ? void 0 : _g.call(console, ...v);
                    const newValues = [];
                    for (const [folderName, folderValues] of Object.entries(folders)) {
                        newValues.push({
                            content: `📁 ${folderName}`,
                            has_submenu: true,
                            callback: () => {
                            },
                            submenu: {
                                options: folderValues.map((value) => {
                                    value.callback = newCallback;
                                    return value;
                                }),
                            },
                        });
                    }
                    const wrapLeaf = (f) => {
                        if (f == null)
                            return f;
                        const item = typeof f === "string" ? { content: f } : Object.assign({}, f);
                        item.callback = newCallback;
                        return item;
                    };
                    menuValues = [].concat(specialOps.map(wrapLeaf).filter((x) => x != null), newValues, folderless.map(wrapLeaf).filter((x) => x != null));
                }
                if (menuOptions.scale == null) {
                    menuOptions.scale = Math.max(((_j = (_h = app.canvas) === null || _h === void 0 ? void 0 : _h.ds) === null || _j === void 0 ? void 0 : _j.scale) || 1, 1);
                }
                super(menuValues, menuOptions);
            }
        }
        LiteGraph.ContextMenu = RgthreeContextMenu;
    },
});
