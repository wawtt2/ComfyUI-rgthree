import type {
  ComfyNodeDef,
  INodeInputSlot,
  LGraphNodeConstructor,
  LLink,
  LinkId,
} from "@comfyorg/frontend";

import {app} from "scripts/app.js";
import {BaseContextNode} from "./context.js";
import {RgthreeBaseServerNode} from "./base_node.js";
import {moveArrayItem, wait} from "rgthree/common/shared_utils.js";
import {RgthreeInvisibleWidget} from "./utils_widgets.js";
import {getInputLink, getOutputLinks} from "./utils.js";
import {
  getContextOutputName,
  InputMutation,
  InputMutationOperation,
} from "./services/context_service.js";
import {SERVICE as CONTEXT_SERVICE} from "./services/context_service.js";

const OWNED_PREFIX = "+";
const REGEX_OWNED_PREFIX = /^\+\s*/;
const REGEX_EMPTY_INPUT = /^\+\s*$/;


/**
 * The base context node that contains some shared between DynamicContext nodes. Not labels
 * `abstract` so we can reference `this` in static methods.
 */
export class DynamicContextNodeBase extends BaseContextNode {
  protected readonly hasShadowInputs: boolean = false;

  getContextInputsList() {
    return this.inputs;
  }

  provideInputsData() {
    const inputs = this.getContextInputsList();
    return inputs
      .map((input, index) => ({
        name: this.stripOwnedPrefix(input.name),
        type: String(input.type),
        index,
      }))
      .filter((i) => i.type !== "*");
  }

  addOwnedPrefix(name: string) {
    return `+ ${this.stripOwnedPrefix(name)}`;
  }

  isOwnedInput(inputOrName: string | null | INodeInputSlot) {
    const name = typeof inputOrName == "string" ? inputOrName : inputOrName?.name || "";
    return REGEX_OWNED_PREFIX.test(name);
  }

  stripOwnedPrefix(name: string) {
    return name.replace(REGEX_OWNED_PREFIX, "");
  }

  // handleUpstreamMutation(mutation: InputMutation) {
  //   throw new Error('handleUpstreamMutation not overridden!')
  // }

  handleUpstreamMutation(mutation: InputMutation) {
    if (!mutation) return;
    if (mutation.operation === InputMutationOperation.ADDED) {
      const slot = mutation.slot;
      if (!slot) {
        // Never throw from a synchronous mutation chain (a throw here bubbles up into LiteGraph's
        // connect handlers and leaves half-updated downstream nodes behind). Skip with a warning.
        console.warn(`[rgthree] Skipping ADDED context mutation without slot data on node ${this.id}`);
        return;
      }
      this.addContextInput(
        this.stripOwnedPrefix(slot.name || ""),
        slot.type as string,
        mutation.slotIndex,
      );
      return;
    }
    if (mutation.operation === InputMutationOperation.REMOVED) {
      if (mutation.slotIndex == null || mutation.slotIndex < 0) return;
      this.removeContextInput(mutation.slotIndex);
      return;
    }
    if (mutation.operation === InputMutationOperation.RENAMED) {
      const slot = mutation.slot;
      if (!slot || mutation.slotIndex == null) return;
      this.renameContextInput(mutation.slotIndex, slot.name || "");
      return;
    }
  }
  override clone() {
    const clonedNode = super.clone();
    if (!clonedNode) return clonedNode;
    const cloned = clonedNode as DynamicContextNodeBase;
    // Trim slot arrays directly rather than calling `removeInput()`/`removeOutput()`. The clone
    // shares the original's id, and newer frontends resolve slot links from the graph's link store
    // by node id, so those calls on a graph-attached clone disconnect the ORIGINAL node's links.
    cloned.inputs.splice(1);
    if (cloned.widgets) {
      while (cloned.widgets.length > 1) {
        // Pass the widget object (not a bare index) so LGraphNode.removeWidget can find it.
        cloned.removeWidget(cloned.widgets[cloned.widgets.length - 1]);
      }
    }
    cloned.outputs.splice(1);
    return cloned;
  }

  /**
   * Adds the basic output_keys widget. Should be called _after_ specific nodes setup their inputs
   * or widgets.
   */
  override onNodeCreated() {
    const node = this;
    this.addCustomWidget(
      new RgthreeInvisibleWidget("output_keys", "RGTHREE_DYNAMIC_CONTEXT_OUTPUTS", "", () => {
        return (node.outputs || [])
          .map((o, i) => i > 0 && o.name)
          .filter((n) => n !== false)
          .join(",");
      }),
    );
  }

  addContextInput(name: string, type: string, slot = -1) {
    const inputs = this.getContextInputsList();
    const prevInputCount = inputs.length;
    // Clamp the requested insertion slot so `moveArrayItem` and `inputs[slot]` always line up
    // (an out-of-range slot previously left `slot` past the end, passing `slot: undefined` to
    // downstream mutations which then threw).
    const insertSlot = slot == null || slot < 0 ? prevInputCount : Math.min(slot, prevInputCount);

    // ComfyUI's link store keys links by slot index, so the links on the slots that are about to
    // shift have to be captured and re-keyed. They are re-keyed from the highest index down,
    // because the store rejects a link landing on an index another link still occupies.
    const shiftedInputLinks: {oldSlot: number; links: LLink[]}[] = [];
    if (!this.hasShadowInputs && insertSlot < prevInputCount) {
      for (let i = insertSlot; i < prevInputCount; i++) {
        const link = getInputLink(this, i);
        if (link) shiftedInputLinks.push({oldSlot: i, links: [link]});
      }
      shiftedInputLinks.sort((a, b) => b.oldSlot - a.oldSlot);
    }

    const shouldAddOutput = type !== "*";
    const prevOutputCount = this.outputs.length;
    const shiftedOutputLinks: {oldSlot: number; links: LLink[]}[] = [];
    if (shouldAddOutput && insertSlot < prevOutputCount) {
      for (let i = insertSlot; i < prevOutputCount; i++) {
        const links = getOutputLinks(this, i);
        if (links.length) shiftedOutputLinks.push({oldSlot: i, links});
      }
      shiftedOutputLinks.sort((a, b) => b.oldSlot - a.oldSlot);
    }

    if (this.hasShadowInputs) {
      inputs.push({name, type, link: null, boundingRect: [0, 0, 0, 0]} as any);
    } else {
      this.addInput(name, type);
    }
    moveArrayItem(inputs, prevInputCount, insertSlot);
    if (this.graph) {
      for (const {oldSlot, links} of shiftedInputLinks) {
        for (const link of links) {
          link.target_slot = oldSlot + 1;
        }
      }
    }

    if (shouldAddOutput) {
      const output = this.addOutput(getContextOutputName(name), type);
      if (type === "COMBO" || String(type).includes(",") || Array.isArray(type)) {
        (output as any).widget = true;
      }
      moveArrayItem(this.outputs, prevOutputCount, insertSlot);
      if (this.graph) {
        for (const {oldSlot, links} of shiftedOutputLinks) {
          for (const link of links) {
            link.origin_slot = oldSlot + 1;
          }
        }
      }
    }
    this.fixInputsOutputsLinkSlots();
    this.inputsMutated({
      operation: InputMutationOperation.ADDED,
      node: this,
      slotIndex: insertSlot,
      slot: inputs[insertSlot]!,
    });
    this.fitSizeToWidgets();
  }

  removeContextInput(slotIndex: number) {
    if (slotIndex == null || slotIndex < 0) return;
    if (this.hasShadowInputs) {
      const inputs = this.getContextInputsList();
      if (slotIndex >= inputs.length) return;
      inputs.splice(slotIndex, 1);
      if (this.outputs[slotIndex]) {
        this.removeOutput(slotIndex);
      }
    } else if (slotIndex < this.inputs.length) {
      this.removeInput(slotIndex);
    }
    this.fitSizeToWidgets();
  }

  renameContextInput(index: number, newName: string, forceOwnBool: boolean | null = null) {
    const inputs = this.getContextInputsList();
    const input = inputs[index];
    if (index < 0 || !input) return;
    const oldName = input.name;
    newName = this.stripOwnedPrefix(newName.trim() || this.getSlotDefaultInputLabel(index));
    if (forceOwnBool === true || (this.isOwnedInput(oldName) && forceOwnBool !== false)) {
      newName = this.addOwnedPrefix(newName);
    }
    if (oldName !== newName) {
      input.name = newName;
      input.removable = this.isOwnedInput(newName);
      if (this.outputs[index]) {
        this.outputs[index]!.name = getContextOutputName(inputs[index]!.name);
      }
      this.inputsMutated({
        node: this,
        operation: InputMutationOperation.RENAMED,
        slotIndex: index,
        slot: input,
      });
    }
  }

  getSlotDefaultInputLabel(slotIndex: number) {
    const inputs = this.getContextInputsList();
    const input = inputs[slotIndex]!;
    let defaultLabel = this.stripOwnedPrefix(input.name).toLowerCase();
    return defaultLabel.toLocaleLowerCase();
  }

  inputsMutated(mutation: InputMutation) {
    CONTEXT_SERVICE.onInputChanges(this, mutation);
  }

  fixInputsOutputsLinkSlots() {
    // Links are re-keyed where the slots are moved (see `addContextInput`); all that's left is to
    // keep the context outputs from being renamed.
    const outputs = this.outputs;
    for (let index = outputs.length - 1; index > 0; index--) {
      const output = outputs[index];
      if (output) {
        output.nameLocked = true;
      }
    }
  }

  static override setUp(comfyClass: typeof LGraphNode, nodeData: ComfyNodeDef) {
    RgthreeBaseServerNode.registerForOverride(comfyClass, nodeData, this);
    // [🤮] ComfyUI only adds "required" inputs to the outputs list when dragging an output to
    // empty space, but since RGTHREE_CONTEXT is optional, it doesn't get added to the menu because
    // ...of course. So, we'll manually add it. Of course, we also have to do this in a timeout
    // because ComfyUI clears out `LiteGraph.slot_types_default_out` in its own 'Comfy.SlotDefaults'
    // extension and we need to wait for that to happen.
    wait(500).then(() => {
      LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"] =
        LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"] || [];
      const comfyClassStr = (comfyClass as LGraphNodeConstructor).comfyClass;
      if (comfyClassStr) {
        LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"].push(comfyClassStr);
      }
    });
  }
}
