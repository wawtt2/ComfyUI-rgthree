import type {ComfyApp, IStringWidget, IComboWidget, IWidget, LGraphNode} from "@comfyorg/frontend";

export type ComfyWidgetFn<WidgetType extends IWidget> = (
  node: LGraphNode,
  inputName: string,
  inputData: any,
  app: ComfyApp,
) => {widget: WidgetType};

export type ComfyWidgetsType = {
  COMBO: ComfyWidgetFn<IComboWidget>;
  STRING: ComfyWidgetFn<IStringWidget>;
  [key: string]: ComfyWidgetFn<IWidget>;
};

/**
 * A dummy ComfyWidgets that we can import from our code, which we'll rewrite later to the comfyui
 * hosted widgets.js
 */
export declare const ComfyWidgets: ComfyWidgetsType;
