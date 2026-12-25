import type {
  LGraphNode,
  ContextMenu,
  IContextMenuOptions,
  IContextMenuValue,
} from "@comfyorg/frontend";

import {app} from "scripts/app.js";
import {rgthree} from "./rgthree.js";
import {SERVICE as CONFIG_SERVICE} from "./services/config_service.js";

const SPECIAL_ENTRIES = [/^(CHOOSE|NONE|DISABLE|OPEN)(\s|$)/i, /^\p{Extended_Pictographic}/gu];

/**
 * Handles a large, flat list of string values given ContextMenu and breaks it up into subfolder, if
 * they exist. This is experimental and initially built to work for CheckpointLoaderSimple.
 */
app.registerExtension({
  name: "rgthree.ContextMenuAutoNest",
  async setup() {
    const logger = rgthree.newLogSession("[ContextMenuAutoNest]");

    const existingContextMenu = LiteGraph.ContextMenu;

    // Subclass the real ContextMenu class rather than replacing it with a plain factory function.
    // Native ContextMenu validates `parentMenu instanceof ContextMenu` and submenus are constructed
    // with `new this.constructor(...)`. A plain wrapper function breaks `instanceof` and the
    // prototype chain, whereas extending keeps both intact (and submenus inherit our nesting).
    class RgthreeContextMenu extends (existingContextMenu as any) {
      constructor(
        values: IContextMenuValue[] = [],
        options: IContextMenuOptions<string, {rgthree_doNotNest: boolean}> = {},
      ) {
        // Work on copies so we never mutate the caller's `values` array or `options` object.
        let menuValues = Array.isArray(values) ? [...values] : values != null ? ([values] as any[]) : [];
        const menuOptions: any = {...(options || {})};

        const threshold = CONFIG_SERVICE.getConfigValue("features.menu_auto_nest.threshold", 20);
        const enabled = CONFIG_SERVICE.getConfigValue("features.menu_auto_nest.subdirs", false);

        // If we're not enabled, or are incompatible, then just pass straight through to super().
        let incompatible: string | boolean =
          !enabled || !!menuOptions?.extra?.rgthree_doNotNest;
        if (!incompatible) {
          if (menuValues.length <= threshold) {
            incompatible = `Skipping context menu auto nesting b/c threshold is not met (${threshold})`;
          }
          // If there's a rgthree_originalCallback, then we're nested and don't need to check things
          // we only expect on the first nesting.
          if (!(menuOptions.parentMenu?.options as any)?.rgthree_originalCallback) {
            if (!menuOptions?.callback) {
              incompatible = `Skipping context menu auto nesting b/c a callback was expected.`;
            } else if (menuValues.some((i) => i != null && typeof i !== "string" && typeof i !== "object")) {
              incompatible = `Skipping context menu auto nesting b/c not all values were strings.`;
            }
          }
        }
        if (incompatible) {
          if (enabled) {
            const [n, v] = logger.infoParts(
              "Skipping context menu auto nesting for incompatible menu.",
            );
            console[n]?.(...v);
          }
          super(menuValues as any, menuOptions);
          return;
        }

        const folders: {[key: string]: IContextMenuValue[]} = {};
        const specialOps: (IContextMenuValue | null)[] = [];
        const folderless: (IContextMenuValue | null)[] = [];
        for (const value of menuValues) {
          if (value == null || (typeof value === "object" && !value.content)) {
            // Keep dividers (null) and non-string label items out of path splitting; pass through
            // plain string items that simply have no slash as folderless entries below.
            if (value == null || typeof value !== "string") {
              folderless.push(value);
              continue;
            }
          }
          const newValue: any =
            typeof value === "string" ? {content: value} : Object.assign({}, value);
          newValue.rgthree_originalValue =
            (value as any).rgthree_originalValue || value;
          const valueContent = newValue.content || "";
          if (typeof valueContent !== "string" || !valueContent) {
            folderless.push(newValue);
            continue;
          }
          const splitBy = valueContent.indexOf("/") > -1 ? "/" : "\\";
          const valueSplit = valueContent.split(splitBy);
          if (valueSplit.length > 1) {
            const key = valueSplit.shift()!;
            newValue.content = valueSplit.join(splitBy);
            folders[key] = folders[key] || [];
            folders[key]!.push(newValue);
          } else if (SPECIAL_ENTRIES.some((r) => r.test(valueContent))) {
            specialOps.push(newValue);
          } else {
            folderless.push(newValue);
          }
        }

        const foldersCount = Object.values(folders).length;
        if (foldersCount > 0) {
          // Propogate the original callback down through the options.
          menuOptions.rgthree_originalCallback =
            menuOptions.rgthree_originalCallback ||
            (menuOptions.parentMenu?.options as any)?.rgthree_originalCallback ||
            menuOptions.callback;
          const oldCallback = menuOptions.rgthree_originalCallback;
          menuOptions.callback = undefined;
          const newCallback = function (
            this: unknown,
            item: IContextMenuValue | string,
            cbOptions: IContextMenuOptions,
            event: MouseEvent,
            parentMenu: ContextMenu | undefined,
            nodeOrExtra: LGraphNode | unknown,
          ) {
            if (typeof oldCallback !== "function") return;
            const originalItem =
              item != null && typeof item === "object" && (item as any).rgthree_originalValue !== undefined
                ? (item as any).rgthree_originalValue
                : item;
            return oldCallback(originalItem as any, cbOptions, event, undefined, nodeOrExtra);
          };
          const [n, v] = logger.infoParts(`Nested folders found (${foldersCount}).`);
          console[n]?.(...v);
          const newValues: IContextMenuValue[] = [];
          for (const [folderName, folderValues] of Object.entries(folders)) {
            newValues.push({
              content: `📁 ${folderName}`,
              has_submenu: true,
              callback: () => {
                /* no-op, use the item callback. */
              },
              submenu: {
                options: folderValues.map((value) => {
                  value!.callback = newCallback;
                  return value;
                }),
              },
            });
          }
          const wrapLeaf = (f: IContextMenuValue | string | null) => {
            if (f == null) return f;
            const item: IContextMenuValue =
              typeof f === "string" ? {content: f} : Object.assign({}, f);
            item.callback = newCallback;
            return item;
          };
          menuValues = ([] as IContextMenuValue[]).concat(
            specialOps.map(wrapLeaf).filter((x): x is IContextMenuValue => x != null),
            newValues,
            folderless.map(wrapLeaf).filter((x): x is IContextMenuValue => x != null),
          );
        }
        if (menuOptions.scale == null) {
          menuOptions.scale = Math.max(app.canvas?.ds?.scale || 1, 1);
        }

        super(menuValues as any, menuOptions);
      }
    }

    (LiteGraph as any).ContextMenu = RgthreeContextMenu;
  },
});
