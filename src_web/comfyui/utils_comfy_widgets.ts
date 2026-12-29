import type {ComfyWidgetsType} from "scripts/widgets.js";
import {app} from "scripts/app.js";

let cachedWidgets: ComfyWidgetsType | null = null;

/**
 * Returns ComfyUI's `ComfyWidgets` registry without importing the internal `scripts/widgets.js`
 * module.
 *
 * Newer ComfyUI frontends log a `[ComfyUI Notice] "scripts/widgets.js" is an internal module...`
 * warning whenever that module is imported. The same registry is exposed on
 * `window.comfyAPI.widgets.ComfyWidgets` (the `scripts/widgets.js` shim just re-exports it), so we
 * read it from there first. Older frontends without the `comfyAPI` global fall back to
 * `app.widgets`.
 */
export function getComfyWidgets(): ComfyWidgetsType {
  if (cachedWidgets) {
    return cachedWidgets;
  }
  const comfyApiWidgets = (globalThis as any).comfyAPI?.widgets?.ComfyWidgets;
  if (comfyApiWidgets?.STRING) {
    cachedWidgets = comfyApiWidgets as ComfyWidgetsType;
    return cachedWidgets;
  }
  const appWidgets = (app as any).widgets;
  if (appWidgets?.STRING) {
    cachedWidgets = appWidgets as ComfyWidgetsType;
    return cachedWidgets;
  }
  throw new Error("Could not locate ComfyUI's ComfyWidgets registry.");
}
