import type {
  ComfyNodeDef,
  LGraphCanvas as TLGraphCanvas,
  LLink,
  LGraph,
  LGraphNode as TLGraphNode,
  IBaseWidget,
  INodeSlot,
  INodeInputSlot,
  INodeOutputSlot,
  IContextMenuValue,
  ISerialisedNode,
  ISlotType,
  LGraphNodeConstructor,
  LGraphEventMode,
  LinkDirection,
  Point,
  ComfyApp,
  LGraphGroup,
  NodeId,
  Subgraph,
  SubgraphNode,
  LinkId,
} from "@comfyorg/frontend";
import type {ComfyApiPrompt, NodeProperty} from "typings/comfy";
import type {Constructor} from "typings/rgthree";

import {app} from "scripts/app.js";
import {api} from "scripts/api.js";
import {Resolver, getResolver, wait} from "rgthree/common/shared_utils.js";
import {RgthreeHelpDialog} from "rgthree/common/dialog.js";

/**
 * Override the api.getNodeDefs call to add a hook for refreshing node defs.
 * This is necessary for power prompt's custom combos. Since API implements
 * add/removeEventListener already, this is rather trivial.
 */
const oldApiGetNodeDefs = api.getNodeDefs;
api.getNodeDefs = async function () {
  const defs = await oldApiGetNodeDefs.call(api);
  this.dispatchEvent(new CustomEvent("fresh-node-defs", {detail: defs}));
  return defs;
};

export enum IoDirection {
  INPUT,
  OUTPUT,
}

const PADDING = 0;

type LiteGraphDir =
  typeof LiteGraph.LEFT | typeof LiteGraph.RIGHT | typeof LiteGraph.UP | typeof LiteGraph.DOWN;
export const LAYOUT_LABEL_TO_DATA: {[label: string]: [LiteGraphDir, Point, Point]} = {
  Left: [LiteGraph.LEFT, [0, 0.5], [PADDING, 0]],
  Right: [LiteGraph.RIGHT, [1, 0.5], [-PADDING, 0]],
  Top: [LiteGraph.UP, [0.5, 0], [0, PADDING]],
  Bottom: [LiteGraph.DOWN, [0.5, 1], [0, -PADDING]],
};
export const LAYOUT_LABEL_OPPOSITES: {[label: string]: string} = {
  Left: "Right",
  Right: "Left",
  Top: "Bottom",
  Bottom: "Top",
};
export const LAYOUT_CLOCKWISE = ["Top", "Right", "Bottom", "Left"];

interface MenuConfig {
  name: string | ((node: TLGraphNode) => string);
  property?: string;
  prepareValue?: (value: NodeProperty | undefined, node: TLGraphNode) => any;
  callback?: (node: TLGraphNode, value?: string) => void;
  subMenuOptions?: (string | null)[] | ((node: TLGraphNode) => (string | null)[]);
}

export function addMenuItem(
  node: LGraphNodeConstructor,
  _app: ComfyApp,
  config: MenuConfig,
  after = "Shape",
) {
  const oldGetExtraMenuOptions = node.prototype.getExtraMenuOptions;
  node.prototype.getExtraMenuOptions = function (
    canvas: TLGraphCanvas,
    menuOptions: IContextMenuValue[],
  ) {
    oldGetExtraMenuOptions && oldGetExtraMenuOptions.apply(this, [canvas, menuOptions]);
    addMenuItemOnExtraMenuOptions(this, config, menuOptions, after);
  };
}

/**
 * Waits for the canvas to be available on app using a single promise.
 */
let canvasResolver: Resolver<TLGraphCanvas> | null = null;
export function waitForCanvas() {
  if (canvasResolver === null) {
    canvasResolver = getResolver<TLGraphCanvas>();
    function _waitForCanvas() {
      if (!canvasResolver!.completed) {
        if (app?.canvas) {
          canvasResolver!.resolve(app.canvas);
        } else {
          requestAnimationFrame(_waitForCanvas);
        }
      }
    }
    _waitForCanvas();
  }
  return canvasResolver.promise;
}

/**
 * Waits for the graph to be available on app using a single promise.
 */
let graphResolver: Resolver<LGraph> | null = null;
export function waitForGraph() {
  if (graphResolver === null) {
    graphResolver = getResolver<LGraph>();
    function _wait() {
      if (!graphResolver!.completed) {
        if (app?.graph) {
          graphResolver!.resolve(app.graph);
        } else {
          requestAnimationFrame(_wait);
        }
      }
    }
    _wait();
  }
  return graphResolver.promise;
}

export function addMenuItemOnExtraMenuOptions(
  node: TLGraphNode,
  config: MenuConfig,
  menuOptions: (IContextMenuValue | null)[],
  after = "Shape",
) {
  let idx = menuOptions
    .slice()
    .reverse()
    .findIndex((option) => (option as any)?.isRgthree);
  if (idx == -1) {
    idx = menuOptions.findIndex((option) => option?.content?.includes(after)) + 1;
    if (!idx) {
      idx = menuOptions.length - 1;
    }
    // Add a separator, and move to the next one.
    menuOptions.splice(idx, 0, null);
    idx++;
  } else {
    idx = menuOptions.length - idx;
  }

  const subMenuOptions =
    typeof config.subMenuOptions === "function"
      ? config.subMenuOptions(node)
      : config.subMenuOptions;

  const item = {
    content: typeof config.name == "function" ? config.name(node) : config.name,
    isRgthree: true, // Mark it, so we can find it.
  } as IContextMenuValue;

  // A declarative `submenu` is rendered by both the LiteGraph menu and the Nodes 2.0 (Vue) menu.
  // Opening a `LiteGraph.ContextMenu` ourselves from a callback would only ever show the old menu.
  if (subMenuOptions?.length) {
    item.submenu = {
      options: subMenuOptions.map((option) => (option ? {content: option} : null)),
      callback: (subValue: IContextMenuValue) => {
        if (config.property) {
          node.properties = node.properties || {};
          node.properties[config.property] = config.prepareValue
            ? config.prepareValue(subValue!.content || "", node)
            : subValue!.content || "";
        }
        config.callback && config.callback(node, subValue?.content);
      },
    };
  } else {
    item.callback = (value: IContextMenuValue) => {
      if (config.property) {
        node.properties = node.properties || {};
        node.properties[config.property] = config.prepareValue
          ? config.prepareValue(node.properties[config.property], node)
          : !node.properties[config.property];
      }
      config.callback && config.callback(node, value?.content);
    };
  }

  menuOptions.splice(idx, 0, item);
}

/**
 * Whether ComfyUI is rendering nodes with the Nodes 2.0 (Vue) renderer. Node level canvas drawing
 * (`onDrawForeground`, etc.) does not run in that mode.
 */
export function isVueNodesMode() {
  return !!(LiteGraph as any).vueNodesMode;
}

/**
 * Resizes a node's height to fit its current widgets (growing or shrinking as needed) while
 * preserving its current width.
 *
 * LiteGraph only grows a node when a widget is added (`addWidget` calls `expandToFitContent`) and
 * never shrinks it when widgets are removed, so nodes whose widget list changes at runtime (Fast
 * Groups Muter/Bypasser, Fast Actions Button, Power Lora Loader, Power Prompt combos, ...) end up
 * with dead space below their options, or keep growing without ever coming back down.
 *
 * Nodes 2.0 uses the node height as a CSS `min-height` and reports the measured content height
 * back into the layout, so setting the computed height (which is never larger than the content
 * needs) lets that feedback settle on the exact content height in both renderers.
 */
export function fitNodeSizeToWidgets(node: TLGraphNode) {
  if (node.flags?.collapsed) {
    return;
  }
  const computed = node.computeSize();
  const width = Math.max(node.size[0], computed[0]);
  const height = computed[1];
  if (Math.abs(node.size[0] - width) > 0.5 || Math.abs(node.size[1] - height) > 0.5) {
    node.setSize([width, height]);
    node.setDirtyCanvas(true, true);
  }
}

/** The currently selected nodes; the canvas' selection also holds groups and reroutes. */
export function getSelectedNodes(canvas: TLGraphCanvas = app.canvas): TLGraphNode[] {
  if (!canvas) return [];
  const isNode = (item: unknown): item is TLGraphNode =>
    item instanceof LGraphNode ||
    (item != null &&
      typeof item === "object" &&
      "id" in item &&
      (item as any).inputs != null &&
      (item as any).outputs != null);
  const items = (canvas as any).selectedItems;
  if (items != null && typeof items[Symbol.iterator] === "function") {
    return [...items].filter(isNode);
  }
  const legacy = (canvas as any).selected_nodes;
  if (legacy && typeof legacy === "object") {
    return Object.values(legacy).filter(isNode);
  }
  return [];
}

/**
 * The link connected to an input slot, or null. `input.link` is deprecated and is now a getter
 * backed by ComfyUI's link store; this reads the same data without the deprecation warning.
 */
export function getInputLink(node: TLGraphNode, slot: number): LLink | null {
  if (!node || slot == null || slot < 0 || slot >= (node.inputs?.length ?? 0)) {
    return null;
  }
  if (!node.graph) {
    return null;
  }
  try {
    if (typeof node.getInputLink === "function") {
      return node.getInputLink(slot) ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * The links leaving an output slot. `output.links` is deprecated and is now a view backed by
 * ComfyUI's link store; this reads the same data without the deprecation warning.
 */
export function getOutputLinks(node: TLGraphNode, slot: number): LLink[] {
  const graph = node?.graph;
  if (!graph || slot == null || slot < 0 || slot >= (node.outputs?.length ?? 0)) {
    return [];
  }
  // Fast path: originIndex lookup in linkStore is O(1) and skips scanning links for empty slots.
  if (typeof node.isOutputConnected === "function" && !node.isOutputConnected(slot)) {
    return [];
  }
  const links: LLink[] = [];
  const source: Iterable<LLink> =
    typeof (graph as any).getLinks === "function"
      ? (graph as any).getLinks()
      : graph.links?.values?.() ?? [];
  for (const link of source) {
    if (
      link &&
      link.origin_id != null &&
      String(link.origin_id) === String(node.id) &&
      Number(link.origin_slot) === slot
    ) {
      links.push(link);
    }
  }
  return links;
}

let contextMenuWidget: {node: TLGraphNode; widget: IBaseWidget} | null = null;
let isTrackingContextMenuWidget = false;

/**
 * Tracks the widget a context menu was opened on in the Nodes 2.0 renderer. That renderer does not
 * ask the node about the widget (the LiteGraph renderer does, via `getSlotMenuOptions`), so we
 * look at the DOM element that was right clicked.
 */
function trackContextMenuWidget() {
  if (isTrackingContextMenuWidget) {
    return;
  }
  isTrackingContextMenuWidget = true;
  window.addEventListener(
    "contextmenu",
    (e) => {
      contextMenuWidget = null;
      const target = e.target instanceof Element ? e.target : null;
      const widgetName = target?.closest("[data-widget-name]")?.getAttribute("data-widget-name");
      const nodeId = target?.closest("[data-node-id]")?.getAttribute("data-node-id");
      if (!widgetName || nodeId == null) {
        return;
      }
      const node = getNodeById(nodeId as NodeId);
      const widget = node?.widgets?.find((w) => w.name === widgetName);
      if (node && widget) {
        contextMenuWidget = {node, widget};
      }
    },
    true,
  );
  // A right click is preceded by a pointerdown, so clearing here leaves us with the widget that
  // was just right clicked, and never a stale one.
  window.addEventListener("pointerdown", () => (contextMenuWidget = null), true);
}

/**
 * Returns the widget on `node` that the context menu currently being built was opened on, if any.
 */
export function getContextMenuWidget(node: TLGraphNode): IBaseWidget | null {
  trackContextMenuWidget();
  return contextMenuWidget?.node === node ? contextMenuWidget.widget : null;
}

type VueNodeOverlay = {
  node: TLGraphNode;
  update: (el: HTMLElement) => void;
  el?: HTMLElement | null;
};
const vueNodeOverlays = new Set<VueNodeOverlay>();
let vueNodeOverlayFrame = 0;

/** The element Nodes 2.0 renders for a node, if it is currently rendered. */
export function getVueNodeElement(node: TLGraphNode): HTMLElement | null {
  // `data-node-type` is only on the real node element, not on node previews.
  return document.querySelector<HTMLElement>(
    `[data-node-id="${CSS.escape(String(node.id))}"][data-node-type]`,
  );
}

function runVueNodeOverlays() {
  vueNodeOverlayFrame = 0;
  if (!vueNodeOverlays.size || !isVueNodesMode()) {
    return;
  }
  for (const overlay of vueNodeOverlays) {
    if (!overlay.el?.isConnected) {
      overlay.el = getVueNodeElement(overlay.node);
    }
    if (overlay.el) {
      overlay.update(overlay.el);
    }
  }
  vueNodeOverlayFrame = requestAnimationFrame(runVueNodeOverlays);
}

/**
 * Nodes 2.0 does not run node level canvas drawing (`onDrawForeground` & friends), so register a
 * callback that is handed the node's own element every frame it is rendered, to keep a DOM overlay
 * in sync. Returns a function that unregisters it.
 */
export function addVueNodeOverlay(node: TLGraphNode, update: (el: HTMLElement) => void) {
  const overlay: VueNodeOverlay = {node, update};
  vueNodeOverlays.add(overlay);
  if (!vueNodeOverlayFrame) {
    vueNodeOverlayFrame = requestAnimationFrame(runVueNodeOverlays);
  }
  return () => vueNodeOverlays.delete(overlay);
}

export function addConnectionLayoutSupport(
  node: LGraphNodeConstructor,
  app: ComfyApp,
  options = [
    ["Left", "Right"],
    ["Right", "Left"],
  ],
  callback?: (node: TLGraphNode) => void,
) {
  addMenuItem(node, app, {
    name: "Connections Layout",
    property: "connections_layout",
    subMenuOptions: options.map((option) => option[0] + (option[1] ? " -> " + option[1] : "")),
    prepareValue: (value, node) => {
      const values = String(value).split(" -> ");
      if (!values[1] && !node.outputs?.length) {
        values[1] = LAYOUT_LABEL_OPPOSITES[values[0]!]!;
      }
      if (!LAYOUT_LABEL_TO_DATA[values[0]!] || !LAYOUT_LABEL_TO_DATA[values[1]!]) {
        throw new Error(`New Layout invalid: [${values[0]}, ${values[1]}]`);
      }
      return values;
    },
    callback: (node) => {
      callback && callback(node);
      node.graph?.setDirtyCanvas(true, true);
    },
  });

  // [🤮] This is deprecated in a https://github.com/Comfy-Org/litegraph.js/pull/716 @v0.9.9 and
  // replaced by getInputPos and getOutputPos conveniently added below.
  node.prototype.getConnectionPos = function (isInput: boolean, slotNumber: number, out: Point) {
    // Purposefully do not need to call the old one.
    return getConnectionPosForLayout(this, isInput, slotNumber, out);
  };
  node.prototype.getInputPos = function (slotNumber: number): Point {
    // Purposefully do not need to call the existing one because we're overriding.
    return getConnectionPosForLayout(this, true, slotNumber, [0, 0]);
  };
  node.prototype.getOutputPos = function (slotNumber: number): Point {
    // Purposefully do not need to call the existing one because we're overriding.
    return getConnectionPosForLayout(this, false, slotNumber, [0, 0]);
  };
}

export function setConnectionsLayout(node: TLGraphNode, newLayout: [string, string]) {
  newLayout = newLayout || (node as any).defaultConnectionsLayout || ["Left", "Right"];
  // If we didn't supply an output layout, and there's no outputs, then just choose the opposite of the
  // input as a safety.
  if (!newLayout[1] && !node.outputs?.length) {
    newLayout[1] = LAYOUT_LABEL_OPPOSITES[newLayout[0]!]!;
  }
  if (!LAYOUT_LABEL_TO_DATA[newLayout[0]] || !LAYOUT_LABEL_TO_DATA[newLayout[1]]) {
    throw new Error(`New Layout invalid: [${newLayout[0]}, ${newLayout[1]}]`);
  }
  node.properties = node.properties || {};
  node.properties["connections_layout"] = newLayout;
}

/** Allows collapsing of connections into one. Pretty unusable, unless you're the muter. */
export function setConnectionsCollapse(
  node: TLGraphNode,
  collapseConnections: boolean | null = null,
) {
  node.properties = node.properties || {};
  collapseConnections =
    collapseConnections !== null ? collapseConnections : !node.properties["collapse_connections"];
  node.properties["collapse_connections"] = collapseConnections;
}

export function getConnectionPosForLayout(
  node: TLGraphNode,
  isInput: boolean,
  slotNumber: number,
  out: Point,
) {
  out = out || new Float32Array(2);
  node.properties = node.properties || {};
  const layout = node.properties["connections_layout"] ||
    (node as any).defaultConnectionsLayout || ["Left", "Right"];
  const collapseConnections = (node.properties["collapse_connections"] as boolean) || false;
  const offset = (node.constructor as any).layout_slot_offset ?? LiteGraph.NODE_SLOT_HEIGHT * 0.5;
  let side = isInput ? layout[0] : layout[1];
  const otherSide = isInput ? layout[1] : layout[0];
  let data = LAYOUT_LABEL_TO_DATA[side]!; // || LAYOUT_LABEL_TO_DATA[isInput ? 'Left' : 'Right'];
  const slotList = node[isInput ? "inputs" : "outputs"];
  const cxn = slotList[slotNumber];
  if (!cxn) {
    console.log("No connection found.. weird", isInput, slotNumber);
    return out;
  }
  // Experimental; doesn't work without node.clip_area set (so it won't draw outside),
  // but litegraph.core inexplicably clips the title off which we want... so, no go.
  // if (cxn.hidden) {
  //   out[0] = node.pos[0] - 100000
  //   out[1] = node.pos[1] - 100000
  //   return out
  // }
  if (cxn.disabled) {
    // Let's store the original colors if have them and haven't yet overridden
    if (cxn.color_on !== "#666665") {
      (cxn as any)._color_on_org = (cxn as any)._color_on_org || cxn.color_on;
      (cxn as any)._color_off_org = (cxn as any)._color_off_org || cxn.color_off;
    }
    cxn.color_on = "#666665";
    cxn.color_off = "#666665";
  } else if (cxn.color_on === "#666665") {
    cxn.color_on = (cxn as any)._color_on_org || undefined;
    cxn.color_off = (cxn as any)._color_off_org || undefined;
  }
  const displaySlot = collapseConnections
    ? 0
    : slotNumber -
      slotList.reduce<number>((count, ioput, index) => {
        count += index < slotNumber && ioput.hidden ? 1 : 0;
        return count;
      }, 0);
  // Set the direction first. This is how the connection line will be drawn.
  cxn.dir = data[0];

  // If we are only 10px tall or wide, then look at connections_dir for the direction.
  const connections_dir = node.properties["connections_dir"] as [LinkDirection, LinkDirection];
  if ((node.size[0] == 10 || node.size[1] == 10) && connections_dir) {
    cxn.dir = connections_dir[isInput ? 0 : 1]!;
  }

  if (side === "Left") {
    if (node.flags.collapsed) {
      var w = (node as any)._collapsed_width || LiteGraph.NODE_COLLAPSED_WIDTH;
      out[0] = node.pos[0];
      out[1] = node.pos[1] - LiteGraph.NODE_TITLE_HEIGHT * 0.5;
    } else {
      // If we're an output, then the litegraph.core hates us; we need to blank out the name
      // because it's not flexible enough to put the text on the inside.
      toggleConnectionLabel(cxn, !isInput || collapseConnections || !!(node as any).hideSlotLabels);
      out[0] = node.pos[0] + offset;
      if ((node.constructor as any)?.type.includes("Reroute")) {
        out[1] = node.pos[1] + node.size[1] * 0.5;
      } else {
        out[1] =
          node.pos[1] +
          (displaySlot + 0.7) * LiteGraph.NODE_SLOT_HEIGHT +
          ((node.constructor as any).slot_start_y || 0);
      }
    }
  } else if (side === "Right") {
    if (node.flags.collapsed) {
      var w = (node as any)._collapsed_width || LiteGraph.NODE_COLLAPSED_WIDTH;
      out[0] = node.pos[0] + w;
      out[1] = node.pos[1] - LiteGraph.NODE_TITLE_HEIGHT * 0.5;
    } else {
      // If we're an input, then the litegraph.core hates us; we need to blank out the name
      // because it's not flexible enough to put the text on the inside.
      toggleConnectionLabel(cxn, isInput || collapseConnections || !!(node as any).hideSlotLabels);
      out[0] = node.pos[0] + node.size[0] + 1 - offset;
      if ((node.constructor as any)?.type.includes("Reroute")) {
        out[1] = node.pos[1] + node.size[1] * 0.5;
      } else {
        out[1] =
          node.pos[1] +
          (displaySlot + 0.7) * LiteGraph.NODE_SLOT_HEIGHT +
          ((node.constructor as any).slot_start_y || 0);
      }
    }

    // Right now, only reroute uses top/bottom, so this may not work for other nodes
    // (like, applying to nodes with titles, collapsed, multiple inputs/outputs, etc).
  } else if (side === "Top") {
    if (!(cxn as any).has_old_label) {
      (cxn as any).has_old_label = true;
      (cxn as any).old_label = cxn.label;
      cxn.label = " ";
    }
    out[0] = node.pos[0] + node.size[0] * 0.5;
    out[1] = node.pos[1] + offset;
  } else if (side === "Bottom") {
    if (!(cxn as any).has_old_label) {
      (cxn as any).has_old_label = true;
      (cxn as any).old_label = cxn.label;
      cxn.label = " ";
    }
    out[0] = node.pos[0] + node.size[0] * 0.5;
    out[1] = node.pos[1] + node.size[1] - offset;
  }
  return out;
}

function toggleConnectionLabel(cxn: any, hide = true) {
  if (hide) {
    if (!(cxn as any).has_old_label) {
      (cxn as any).has_old_label = true;
      (cxn as any).old_label = cxn.label;
    }
    cxn.label = " ";
  } else if (!hide && (cxn as any).has_old_label) {
    (cxn as any).has_old_label = false;
    cxn.label = (cxn as any).old_label;
    (cxn as any).old_label = undefined;
  }
  return cxn;
}

export function addHelpMenuItem(
  node: TLGraphNode,
  content: string,
  menuOptions: (IContextMenuValue | null)[],
) {
  addMenuItemOnExtraMenuOptions(
    node,
    {
      name: "🛟 Node Help",
      callback: (node) => {
        if ((node as any).showHelp) {
          (node as any).showHelp();
        } else {
          new RgthreeHelpDialog(node, content).show();
        }
      },
    },
    menuOptions,
    "Properties Panel",
  );
}

export enum PassThroughFollowing {
  ALL,
  NONE,
  REROUTE_ONLY,
}

/**
 * Determines if, when doing a chain lookup for connected nodes, we want to pass through this node,
 * like reroutes, etc.
 */
export function shouldPassThrough(
  node?: TLGraphNode | null,
  passThroughFollowing = PassThroughFollowing.ALL,
) {
  const type = (node?.constructor as typeof TLGraphNode)?.type;
  if (!type || passThroughFollowing === PassThroughFollowing.NONE) {
    return false;
  }
  if (passThroughFollowing === PassThroughFollowing.REROUTE_ONLY) {
    return type.includes("Reroute");
  }
  return (
    type.includes("Reroute") || type.includes("Node Combiner") || type.includes("Node Collector")
  );
}

function filterOutPassthroughNodes(
  infos: ConnectedNodeInfo[],
  passThroughFollowing = PassThroughFollowing.ALL,
) {
  return infos.filter((i) => !shouldPassThrough(i.node, passThroughFollowing));
}

/**
 * Looks through the immediate chain of a node to collect all connected nodes, passing through nodes
 * like reroute, etc. Will also disconnect duplicate nodes from a provided node
 */
export function getConnectedInputNodes(
  startNode: TLGraphNode,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
): TLGraphNode[] {
  return getConnectedNodesInfo(
    startNode,
    IoDirection.INPUT,
    currentNode,
    slot,
    passThroughFollowing,
  ).map((n) => n.node);
}
export function getConnectedInputInfosAndFilterPassThroughs(
  startNode: TLGraphNode,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
) {
  return filterOutPassthroughNodes(
    getConnectedNodesInfo(startNode, IoDirection.INPUT, currentNode, slot, passThroughFollowing),
    passThroughFollowing,
  );
}
export function getConnectedInputNodesAndFilterPassThroughs(
  startNode: TLGraphNode,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
): TLGraphNode[] {
  return getConnectedInputInfosAndFilterPassThroughs(
    startNode,
    currentNode,
    slot,
    passThroughFollowing,
  ).map((n) => n.node);
}

export function getConnectedOutputNodes(
  startNode: TLGraphNode,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
): TLGraphNode[] {
  return getConnectedNodesInfo(
    startNode,
    IoDirection.OUTPUT,
    currentNode,
    slot,
    passThroughFollowing,
  ).map((n) => n.node);
}

export function getConnectedOutputNodesAndFilterPassThroughs(
  startNode: TLGraphNode,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
): TLGraphNode[] {
  return filterOutPassthroughNodes(
    getConnectedNodesInfo(startNode, IoDirection.OUTPUT, currentNode, slot, passThroughFollowing),
    passThroughFollowing,
  ).map((n) => n.node);
}

export type ConnectedNodeInfo = {
  node: TLGraphNode;
  travelFromSlot: number;
  travelToSlot: number;
  originTravelFromSlot: number;
};

export function getConnectedNodesInfo(
  startNode: TLGraphNode,
  dir = IoDirection.INPUT,
  currentNode?: TLGraphNode,
  slot?: number,
  passThroughFollowing = PassThroughFollowing.ALL,
  originTravelFromSlot?: number,
): ConnectedNodeInfo[] {
  currentNode = currentNode || startNode;
  let rootNodes: ConnectedNodeInfo[] = [];
  if (startNode === currentNode || shouldPassThrough(currentNode, passThroughFollowing)) {
    slot = slot != null && slot > -1 ? slot : undefined;
    let links: (LLink | null)[];
    if (dir == IoDirection.OUTPUT) {
      const slotCount = slot != null ? slot + 1 : currentNode.outputs?.length || 0;
      links = [];
      for (let i = slot != null ? slot : 0; i < slotCount; i++) {
        links.push(...getOutputLinks(currentNode, i));
      }
    } else {
      const slotCount = slot != null ? slot + 1 : currentNode.inputs?.length || 0;
      links = [];
      for (let i = slot != null ? slot : 0; i < slotCount; i++) {
        links.push(getInputLink(currentNode, i));
      }
    }
    const graph = currentNode.graph ?? app.graph;
    for (const link of links) {
      if (!link) {
        continue;
      }
      const travelFromSlot = dir == IoDirection.OUTPUT ? link.origin_slot : link.target_slot;
      const connectedId = dir == IoDirection.OUTPUT ? link.target_id : link.origin_id;
      const travelToSlot = dir == IoDirection.OUTPUT ? link.target_slot : link.origin_slot;
      originTravelFromSlot = originTravelFromSlot != null ? originTravelFromSlot : travelFromSlot;
      const originNode: TLGraphNode = graph.getNodeById(connectedId)!;
      if (!originNode) {
        console.error("No connected node found... weird");
        continue;
      }
      if (rootNodes.some((n) => n.node == originNode)) {
        console.log(
          `${startNode.title} (${startNode.id}) seems to have two links to ${originNode.title} (${
            originNode.id
          }). One may be stale: ${links.map((l) => l?.id).join(", ")}`,
        );
      } else {
        // Add the node and, if it's a pass through, let's collect all its nodes as well.
        rootNodes.push({node: originNode, travelFromSlot, travelToSlot, originTravelFromSlot});
        if (shouldPassThrough(originNode, passThroughFollowing)) {
          for (const foundNode of getConnectedNodesInfo(
            startNode,
            dir,
            originNode,
            undefined,
            undefined,
            originTravelFromSlot,
          )) {
            if (!rootNodes.map((n) => n.node).includes(foundNode.node)) {
              rootNodes.push(foundNode);
            }
          }
        }
      }
    }
  }
  return rootNodes;
}

export type ConnectionType = {
  type: string | string[];
  name: string | undefined;
  label: string | undefined;
};

/**
 * Follows a connection until we find a type associated with a slot.
 * `skipSelf` skips the current slot, useful when we may have a dynamic slot that we want to start
 * from, but find a type _after_ it (in case it needs to change).
 */
export function followConnectionUntilType(
  node: TLGraphNode,
  dir: IoDirection,
  slotNum?: number,
  skipSelf = false,
): ConnectionType | null {
  const slots = dir === IoDirection.OUTPUT ? node.outputs : node.inputs;
  if (!slots || !slots.length) {
    return null;
  }
  let type: ConnectionType | null = null;
  if (slotNum != null) {
    if (!slots[slotNum]) {
      return null;
    }
    type = getTypeFromSlot(node, slotNum, dir, skipSelf);
  } else {
    for (let i = 0; i < slots.length; i++) {
      type = getTypeFromSlot(node, i, dir, skipSelf);
      if (type) {
        break;
      }
    }
  }
  return type;
}

/**
 * Gets the type from a slot. If the type is '*' then it will follow the node to find the next slot.
 */
function getTypeFromSlot(
  node: TLGraphNode,
  slotNum: number,
  dir: IoDirection,
  skipSelf = false,
): ConnectionType | null {
  const graph = node.graph ?? app.canvas.getCurrentGraph()!;
  const slot = (dir === IoDirection.OUTPUT ? node.outputs : node.inputs)?.[slotNum];
  const type = slot?.type;
  if (!skipSelf && type != null && type != "*") {
    return {type: type as string, label: slot?.label, name: slot?.name};
  }
  const links = getSlotLinks(node, slotNum, dir);
  for (const {link} of links) {
    const connectedId = dir == IoDirection.OUTPUT ? link.target_id : link.origin_id;
    const connectedSlotNum = dir == IoDirection.OUTPUT ? link.target_slot : link.origin_slot;
    const connectedNode: TLGraphNode = graph.getNodeById(connectedId)!;
    if (!connectedNode) {
      continue;
    }
    // Reversed since if we're traveling down the output we want the connected node's input, etc.
    const connectedSlots =
      dir === IoDirection.OUTPUT ? connectedNode.inputs : connectedNode.outputs;
    const connectedSlot = connectedSlots[connectedSlotNum];
    if (connectedSlot?.type != null && connectedSlot?.type != "*") {
      return {
        type: connectedSlot.type as string,
        label: connectedSlot?.label,
        name: connectedSlot?.name,
      };
    } else if (connectedSlot?.type == "*") {
      return followConnectionUntilType(connectedNode, dir);
    }
  }
  return null;
}

export async function replaceNode(
  existingNode: TLGraphNode,
  typeOrNewNode: string | TLGraphNode,
  inputNameMap?: Map<string, string>,
) {
  const existingCtor = existingNode.constructor as typeof TLGraphNode;

  const newNode =
    typeof typeOrNewNode === "string" ? LiteGraph.createNode(typeOrNewNode)! : typeOrNewNode;
  // Port title (maybe) the position, size, and properties from the old node.
  if (existingNode.title != existingCtor.title) {
    newNode.title = existingNode.title;
  }
  newNode.pos = [...existingNode.pos] as Point;
  newNode.properties = {...existingNode.properties};
  const oldComputeSize = [...existingNode.computeSize()];
  // oldSize to use. If we match the smallest size (computeSize) then don't record and we'll use
  // the smalles side after conversion.
  const oldSize = [
    existingNode.size[0] === oldComputeSize[0] ? null : existingNode.size[0],
    existingNode.size[1] === oldComputeSize[1] ? null : existingNode.size[1],
  ];

  let setSizeIters = 0;
  const setSizeFn = () => {
    // Size gets messed up when ComfyUI adds the text widget, so reset after a delay.
    // Since we could be adding many more slots, let's take the larger of the two.
    const newComputesize = newNode.computeSize();
    newNode.size[0] = Math.max(oldSize[0] || 0, newComputesize[0]);
    newNode.size[1] = Math.max(oldSize[1] || 0, newComputesize[1]);
    setSizeIters++;
    if (setSizeIters > 10) {
      requestAnimationFrame(setSizeFn);
    }
  };
  setSizeFn();

  // We now collect the links data, inputs and outputs, of the old node since these will be
  // lost when we remove it.
  const links: {
    node: TLGraphNode;
    slot: number | string;
    targetNode: TLGraphNode;
    targetSlot: number | string;
  }[] = [];
  const graph = existingNode.graph || app.graph;
  for (const [index, output] of existingNode.outputs.entries()) {
    for (const link of getOutputLinks(existingNode, index)) {
      const targetNode = graph.getNodeById(link.target_id)!;
      links.push({node: newNode, slot: output.name, targetNode, targetSlot: link.target_slot});
    }
  }
  for (const [index, input] of existingNode.inputs.entries()) {
    const link = getInputLink(existingNode, index);
    if (link) {
      const originNode = graph.getNodeById(link.origin_id)!;
      links.push({
        node: originNode,
        slot: link.origin_slot,
        targetNode: newNode,
        targetSlot: inputNameMap?.has(input.name)
          ? inputNameMap.get(input.name)!
          : input.name || index,
      });
    }
  }
  // Add the new node, remove the old node.
  graph.add(newNode);
  await wait();
  // Now go through and connect the other nodes up as they were.
  for (const link of links) {
    link.node.connect(link.slot, link.targetNode, link.targetSlot);
  }
  await wait();
  graph.remove(existingNode);
  newNode.size = newNode.computeSize();
  newNode.setDirtyCanvas(true, true);
  return newNode;
}

export function getOriginNodeByLink(linkId?: LinkId | null) {
  let node: TLGraphNode | null = null;
  if (linkId != null) {
    const link = getLinkById(linkId);
    node = (link != null && getNodeById(link.origin_id)) || null;
  }
  return node;
}

/**
 * Gets a link by id across all graphs and subgraphs.
 */
export function getLinkById(linkId?: LinkId | null): LLink | null {
  if (linkId == null) return null;
  const rawLinkId: any = linkId;
  const numericId =
    typeof rawLinkId === "string" && rawLinkId.trim() !== "" && !Number.isNaN(Number(rawLinkId))
      ? Number(rawLinkId)
      : linkId;
  const fromGraph = (graph: any): LLink | null => {
    if (!graph) return null;
    if (typeof graph.getLink === "function") {
      const found = graph.getLink(linkId) ?? (numericId !== linkId ? graph.getLink(numericId) : null);
      if (found) return found;
    }
    const links = graph.links;
    if (links && typeof links.get === "function") {
      return links.get(linkId) ?? (numericId !== linkId ? links.get(numericId) : null) ?? null;
    }
    return links?.[linkId] ?? (numericId !== linkId ? links?.[numericId] : null) ?? null;
  };
  return (
    fromGraph(app.graph) ||
    fromGraph(app.canvas?.getCurrentGraph?.()) ||
    findSomethingInAllSubgraphs((subgraph) => fromGraph(subgraph)) ||
    null
  );
}

/**
 * Gets a node by id across all graphs and subgraphs.
 */
export function getNodeById(id: NodeId) {
  if (id == null) return null;
  let node = app.graph?.getNodeById?.(id);
  node = node ?? app.canvas?.getCurrentGraph?.()?.getNodeById?.(id) ?? null;
  return node || findSomethingInAllSubgraphs((subgraph) => subgraph?.getNodeById(id) ?? null);
}

/**
 * Given a serialized workflow, get the mutable node data.
 *
 * Should be kept up to date with `py/utils_graph#get_worflow_node`
 */
export function getNodeByIdFromApiPrompt(apiPrompt: ComfyApiPrompt, id: string | number) {
  const fullId = getFullNodeIdFromApiPrompt(apiPrompt, id);
  const workflow = apiPrompt.workflow ?? {};
  const nodeIds = String(fullId).split(":");
  const workflowNodes = workflow?.["nodes"] ?? [];
  const workflowSubgraphs = workflow?.["definitions"]?.["subgraphs"] ?? [];

  let nodesList = workflowNodes;
  let found: ISerialisedNode | null = null;

  for (const nodeId of nodeIds) {
    found = nodesList.find((n: ISerialisedNode) => String(n.id) === String(nodeId)) || null;
    if (found?.["type"]) {
      const subgraph =
        workflowSubgraphs.find((n: ISerialisedNode) => n.id === found!["type"]) || null;
      if (subgraph?.["nodes"]) {
        nodesList = subgraph["nodes"];
      }
    }
  }
  return found;
}

/**
 * Finds the correct "full id" of a node (that is, with subgraph prefixes like "5:12:5"). This is
 * really only important when attempting to modify the prompt sent to the backend, like the seed
 * node does to generate a new seed on the client.
 *
 * Because the prompt `output` is an object keyed by full id, we can look to see if it has either
 * the id passed in (either a single id, or an already-full id), or ends with the id passed in.
 *
 * NOTE: This does NOT find subgraph nodes since they do not exist in `apiPrompt.output`.
 * TODO: We could search for subgraph nodes in the `apiPrompt.workflow.definitions.subgraphs`.
 */
export function getFullNodeIdFromApiPrompt(apiPrompt: ComfyApiPrompt, id: string | number) {
  const output = apiPrompt.output ?? {};
  return output[id] ? id : Object.keys(output).find((i) => i.endsWith(`:${id}`));
}

/**
 * [🤮] At some point ComfyUI added a second param for `openSubgraph` which is the node representing
 * the subgraph in the UI that a user would double click (at least, from what I can tell).
 * Unfortunately, we sometimes want to open a subgraph without knowing what that node is (like, from
 * a bookmark).
 *
 * While that doesn't break right now, it does throw an error. As a best-attempt to fix their
 * no longer allowing a subgraph to just open, we can search all nodes for subgraphs for the one
 * that represents the subgraph itself.
 */
export function findFromNodeForSubgraph(subgraphId: string): SubgraphNode | null {
  const node =
    findSomethingInAllSubgraphs((subgraph) =>
      subgraph.nodes
        .filter((node) => node.isSubgraphNode())
        .find((node) => node.subgraph.id === subgraphId),
    ) ?? null;
  return node;
}

/**
 * Finds something across all the graphs and subgraphs.
 */
function findSomethingInAllSubgraphs<T>(fn: (subgraph: Subgraph) => T | null): T | null {
  const rootGraph = app.rootGraph ?? app.graph?.rootGraph ?? app.graph;
  if (!rootGraph) return null;
  const subgraphs = new Set<any>([rootGraph]);
  const subMap = rootGraph.subgraphs;
  if (subMap && typeof subMap.values === "function") {
    for (const subgraph of subMap.values()) {
      if (subgraph) subgraphs.add(subgraph);
    }
  }
  for (const subgraph of subgraphs) {
    const thing = fn(subgraph as Subgraph);
    if (thing) return thing;
  }
  return null;
}

export function applyMixins(original: Constructor<TLGraphNode>, constructors: any[]) {
  constructors.forEach((baseCtor) => {
    Object.getOwnPropertyNames(baseCtor.prototype).forEach((name) => {
      Object.defineProperty(
        original.prototype,
        name,
        Object.getOwnPropertyDescriptor(baseCtor.prototype, name) || Object.create(null),
      );
    });
  });
}

/**
 * Retruns a list of `{id: number, link: LLlink}` for a given input or output slot of a node.
 *
 * Obviously, for an input, this will be a max of one.
 */
export function getSlotLinks(node: TLGraphNode, slot: number, dir: IoDirection) {
  const links: {id: LinkId; link: LLink}[] = [];
  if (dir === IoDirection.OUTPUT) {
    for (const link of getOutputLinks(node, slot)) {
      links.push({id: link.id, link});
    }
  } else {
    const link = getInputLink(node, slot);
    if (link) {
      links.push({id: link.id, link});
    }
  }
  return links;
}

/**
 * Given a node, whether we're dealing with INPUTS or OUTPUTS, and the server data, re-arrange then
 * slots to match the order.
 */
export async function matchLocalSlotsToServer(
  node: TLGraphNode,
  direction: IoDirection,
  serverNodeData: ComfyNodeDef,
) {
  const serverSlotNames =
    direction == IoDirection.INPUT
      ? Object.keys(serverNodeData.input?.optional || {})
      : (serverNodeData.output_name ?? []);
  const serverSlotTypes =
    direction == IoDirection.INPUT
      ? (Object.values(serverNodeData.input?.optional || {}).map((i: any) => i[0]) as string[])
      : serverNodeData.output;
  const slots = direction == IoDirection.INPUT ? node.inputs : node.outputs;

  // Let's go through the node data names and make sure our current ones match, and update if not.
  const firstIndex = slots.findIndex((o, i) => i !== serverSlotNames.indexOf(o.name));
  if (firstIndex === -1) {
    return;
  }

  const oldSlots = [...slots];
  // Match each server name to at most one old slot (consuming duplicates once instead of letting
  // `indexOf` map several groups onto the same target input slot).
  const matchedOldSlotByServerIndex: (INodeInputSlot | INodeOutputSlot | undefined)[] = [];
  const usedOldIndices = new Set<number>();
  for (const serverSlotName of serverSlotNames) {
    const matchIndex = oldSlots.findIndex(
      (s, i) => !usedOldIndices.has(i) && s.name === serverSlotName,
    );
    if (matchIndex > -1) {
      usedOldIndices.add(matchIndex);
      matchedOldSlotByServerIndex.push(oldSlots[matchIndex]);
    } else {
      matchedOldSlotByServerIndex.push(undefined);
    }
  }

  if (direction == IoDirection.INPUT) {
    // Capture each link before any slot removal/reorder so we can pair it with its slot object.
    const linksByOldSlot = new Map<object, LLink>();
    oldSlots.forEach((slotObj, index) => {
      if (!usedOldIndices.has(index)) return;
      const link = getInputLink(node, index);
      if (link) linksByOldSlot.set(slotObj as object, link);
    });

    // Remove slots that are not part of the server's layout via the official removeInput(), which
    // updates linkStore and removes callbacks cleanly.
    for (let i = oldSlots.length - 1; i >= 0; i--) {
      if (!usedOldIndices.has(i)) {
        const currentIdx = node.inputs.indexOf(oldSlots[i] as any);
        if (currentIdx > -1) node.removeInput(currentIdx);
      }
    }

    const finalSlots: any[] = [];
    const linksToMove: {link: LLink; slot: number}[] = [];
    for (let i = 0; i < serverSlotNames.length; i++) {
      const existing = matchedOldSlotByServerIndex[i];
      if (existing) {
        finalSlots.push(existing);
        const link = linksByOldSlot.get(existing as object);
        if (link) linksToMove.push({link, slot: i});
      } else {
        finalSlots.push(node.addInput(serverSlotNames[i]!, serverSlotTypes?.[i] as any));
      }
    }

    // Park input links at distinct, non-negative-free temporary slots first so the link store
    // never sees two links competing for the same target slot during a permutation.
    linksToMove.forEach(({link}, index) => {
      if (node.graph && link.target_slot !== -1000 - index) {
        link.target_slot = -1000 - index;
      }
    });
    node.inputs.splice(0, node.inputs.length, ...finalSlots);
    for (const {link, slot} of linksToMove) {
      if (node.graph) link.target_slot = slot;
    }
  } else {
    const linksBySlotObj = new Map<object, LLink[]>();
    oldSlots.forEach((slotObj, index) => {
      if (!usedOldIndices.has(index)) return;
      linksBySlotObj.set(slotObj as object, getOutputLinks(node, index));
    });

    for (let i = oldSlots.length - 1; i >= 0; i--) {
      if (!usedOldIndices.has(i)) {
        const currentIdx = node.outputs.indexOf(oldSlots[i] as any);
        if (currentIdx > -1) node.removeOutput(currentIdx);
      }
    }

    const finalSlots: any[] = [];
    for (let i = 0; i < serverSlotNames.length; i++) {
      const existing = matchedOldSlotByServerIndex[i] as INodeOutputSlot | undefined;
      if (existing) {
        finalSlots.push(existing);
      } else {
        finalSlots.push(node.addOutput(serverSlotNames[i]!, serverSlotTypes?.[i] as any));
      }
    }
    node.outputs.splice(0, node.outputs.length, ...finalSlots);

    // Outputs have no uniqueness constraint on `origin_slot` in linkStore, so rekey directly.
    for (let i = 0; i < finalSlots.length; i++) {
      const links = linksBySlotObj.get(finalSlots[i] as object) || [];
      for (const link of links) {
        if (link.origin_slot !== i) {
          link.origin_slot = i;
        }
        // If our next node is a Reroute, then let's get it to update the type.
        const nextNode = (node.graph ?? app.graph)?.getNodeById?.(link.target_id);
        const nextType = (nextNode?.constructor as any)?.type;
        if (nextNode && typeof nextType === "string" && nextType.includes("Reroute")) {
          (nextNode as any).stabilize && (nextNode as any).stabilize();
        }
      }
    }
  }
}

export function isValidConnection(ioA?: INodeSlot | null, ioB?: INodeSlot | null) {
  if (!ioA || !ioB) {
    return false;
  }
  const typeA = String(ioA.type);
  const typeB = String(ioB.type);
  // What does litegraph think, which includes looking at array values.
  let isValid = LiteGraph.isValidConnection(typeA, typeB);

  // This is here to fix the churn happening in list types in comfyui itself..
  // https://github.com/comfyanonymous/ComfyUI/issues/1674
  if (!isValid) {
    let areCombos =
      (typeA.includes(",") && typeB === "COMBO") || (typeA === "COMBO" && typeB.includes(","));
    // We don't want to let any old combo connect to any old combo, so we'll look at the names too.
    if (areCombos) {
      // Some nodes use "_name" and some use "model" and "ckpt", so normalize
      const nameA = ioA.name.toUpperCase().replace("_NAME", "").replace("CKPT", "MODEL");
      const nameB = ioB.name.toUpperCase().replace("_NAME", "").replace("CKPT", "MODEL");
      isValid = nameA.includes(nameB) || nameB.includes(nameA);
    }
  }
  return isValid;
}

/**
 * Patches the LiteGraph.isValidConnection so old nodes can connect to this new COMBO type for all
 * lists (without users needing to go through and re-create all their nodes one by one).
 */
const oldIsValidConnection = LiteGraph.isValidConnection;
LiteGraph.isValidConnection = function (typeA: ISlotType, typeB: ISlotType): boolean {
  let isValid = oldIsValidConnection.call(LiteGraph, typeA, typeB);
  if (!isValid) {
    typeA = String(typeA);
    typeB = String(typeB);
    // This is waaaay too liberal and now any combos can connect to any combos. But we only have the
    // types (not names like my util above), and connecting too liberally is better than old nodes
    // with lists not being able to connect to this new COMBO type. And, anyway, it matches the
    // current behavior today with new nodes anyway, where all lists are COMBO types.
    // Refs: https://github.com/comfyanonymous/ComfyUI/issues/1674
    //       https://github.com/comfyanonymous/ComfyUI/pull/1675
    let areCombos =
      (typeA.includes(",") && typeB === "COMBO") || (typeA === "COMBO" && typeB.includes(","));
    isValid = areCombos;
  }
  return isValid;
};

/**
 * Returns a list of output nodes given a list of nodes.
 */
export function getOutputNodes(nodes: TLGraphNode[]) {
  return (
    nodes?.filter((n) => {
      return (
        n.mode != LiteGraph.NEVER && ((n.constructor as any).nodeData as ComfyNodeDef)?.output_node
      );
    }) || []
  );
}

/**
 * Changes the mode of a node. We must go through this to change a node's mode after the
 * introduction of subgraphs, as ComfyUI doesn't update the mode of a node in a subgraph on its own.
 */
export function changeModeOfNodes(nodeOrNodes: TLGraphNode | TLGraphNode[], mode: LGraphEventMode) {
  reduceNodesDepthFirst(nodeOrNodes, (n) => {
    n.mode = mode;
  });
}

/**
 * Performs depth-first traversal of nodes and their subgraphs.
 * Adapted from ComfyUI Frontend's method.
 */
export function reduceNodesDepthFirst(
  nodeOrNodes: TLGraphNode | TLGraphNode[],
  reduceFn: (node: TLGraphNode) => void,
): void;
export function reduceNodesDepthFirst<T>(
  nodeOrNodes: TLGraphNode | TLGraphNode[],
  reduceFn: (node: TLGraphNode, reduceTo: T) => T | void,
  reduceTo: T,
): T;
export function reduceNodesDepthFirst<T>(
  nodeOrNodes: TLGraphNode | TLGraphNode[],
  reduceFn: (node: TLGraphNode, reduceTo: T) => T | void,
  reduceTo?: T,
): T {
  const nodes = Array.isArray(nodeOrNodes) ? nodeOrNodes : [nodeOrNodes];
  const stack: Array<{node: TLGraphNode}> = nodes.map((node) => ({node}));

  // Process stack iteratively (DFS)
  while (stack.length > 0) {
    const {node} = stack.pop()!;
    const result = reduceFn(node, reduceTo as T);
    if (result !== undefined && result !== reduceTo) {
      reduceTo = result;
    }

    // If it's a subgraph and we should expand, add children to stack
    if (node.isSubgraphNode?.() && node.subgraph) {
      // Process children in reverse order to maintain left-to-right DFS processing
      // when popping from stack (LIFO). Iterate backwards to avoid array reversal.
      const children = node.subgraph.nodes;
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({node: children[i]!});
      }
    }
  }
  return reduceTo as T;
}

/**
 * Found an issue where group._nodes had nodes that weren't in the actual group. group._nodes is
 * marked deprecated, so we'll go ahead and use _children and filter.
 */
export function getGroupNodes(group: LGraphGroup): TLGraphNode[] {
  return Array.from(group._children).filter((c) => c instanceof LGraphNode);
}

/**
 * Gets a node identifier alongside the graph identifier.
 *
 * Perhaps a bug, but it appears the same node id _could_ be in different subgraphs (or, at least,
 * was definitively reported to be in the main graph, and a subgraph). So, if we're trying
 * identifying a node alongside other nodes (like, a cache map), we need to keep the graph id along
 * side it as well.
 */
export function getGraphDependantNodeKey(node: TLGraphNode): string {
  const graph = node.graph ?? app.graph;
  return `${graph.id}:${node.id}`;
}

/**
 * Gets a full color string, including parsing from the LGraphCanvas data.
 */
export function getFullColor(
  color?: string,
  liteGraphKey: "groupcolor" | "color" | "bgcolor" = "color",
) {
  if (!color) {
    return "";
  }
  if (LGraphCanvas.node_colors[color]) {
    color = LGraphCanvas.node_colors[color]![liteGraphKey];
  }
  color = color.replace("#", "").toLocaleLowerCase();
  if (color.length === 3) {
    color = color.replace(/(.)(.)(.)/, "$1$1$2$2$3$3");
  }
  return `#${color}`;
}
