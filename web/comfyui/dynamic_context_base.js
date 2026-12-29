import { BaseContextNode } from "./context.js";
import { RgthreeBaseServerNode } from "./base_node.js";
import { moveArrayItem, wait } from "../../api/rgthree/common/shared_utils.js";
import { RgthreeInvisibleWidget } from "./utils_widgets.js";
import { getInputLink, getOutputLinks } from "./utils.js";
import { getContextOutputName, InputMutationOperation, } from "./services/context_service.js";
import { SERVICE as CONTEXT_SERVICE } from "./services/context_service.js";
const OWNED_PREFIX = "+";
const REGEX_OWNED_PREFIX = /^\+\s*/;
const REGEX_EMPTY_INPUT = /^\+\s*$/;
export class DynamicContextNodeBase extends BaseContextNode {
    constructor() {
        super(...arguments);
        this.hasShadowInputs = false;
    }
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
    addOwnedPrefix(name) {
        return `+ ${this.stripOwnedPrefix(name)}`;
    }
    isOwnedInput(inputOrName) {
        const name = typeof inputOrName == "string" ? inputOrName : (inputOrName === null || inputOrName === void 0 ? void 0 : inputOrName.name) || "";
        return REGEX_OWNED_PREFIX.test(name);
    }
    stripOwnedPrefix(name) {
        return name.replace(REGEX_OWNED_PREFIX, "");
    }
    handleUpstreamMutation(mutation) {
        if (!mutation)
            return;
        if (mutation.operation === InputMutationOperation.ADDED) {
            const slot = mutation.slot;
            if (!slot) {
                console.warn(`[rgthree] Skipping ADDED context mutation without slot data on node ${this.id}`);
                return;
            }
            this.addContextInput(this.stripOwnedPrefix(slot.name || ""), slot.type, mutation.slotIndex);
            return;
        }
        if (mutation.operation === InputMutationOperation.REMOVED) {
            if (mutation.slotIndex == null || mutation.slotIndex < 0)
                return;
            this.removeContextInput(mutation.slotIndex);
            return;
        }
        if (mutation.operation === InputMutationOperation.RENAMED) {
            const slot = mutation.slot;
            if (!slot || mutation.slotIndex == null)
                return;
            this.renameContextInput(mutation.slotIndex, slot.name || "");
            return;
        }
    }
    clone() {
        const clonedNode = super.clone();
        if (!clonedNode)
            return clonedNode;
        const cloned = clonedNode;
        cloned.inputs.splice(1);
        if (cloned.widgets) {
            while (cloned.widgets.length > 1) {
                cloned.removeWidget(cloned.widgets[cloned.widgets.length - 1]);
            }
        }
        cloned.outputs.splice(1);
        return cloned;
    }
    onNodeCreated() {
        const node = this;
        this.addCustomWidget(new RgthreeInvisibleWidget("output_keys", "RGTHREE_DYNAMIC_CONTEXT_OUTPUTS", "", () => {
            return (node.outputs || [])
                .map((o, i) => i > 0 && o.name)
                .filter((n) => n !== false)
                .join(",");
        }));
    }
    addContextInput(name, type, slot = -1) {
        const inputs = this.getContextInputsList();
        const prevInputCount = inputs.length;
        const insertSlot = slot == null || slot < 0 ? prevInputCount : Math.min(slot, prevInputCount);
        const shiftedInputLinks = [];
        if (!this.hasShadowInputs && insertSlot < prevInputCount) {
            for (let i = insertSlot; i < prevInputCount; i++) {
                const link = getInputLink(this, i);
                if (link)
                    shiftedInputLinks.push({ oldSlot: i, links: [link] });
            }
            shiftedInputLinks.sort((a, b) => b.oldSlot - a.oldSlot);
        }
        const shouldAddOutput = type !== "*";
        const prevOutputCount = this.outputs.length;
        const shiftedOutputLinks = [];
        if (shouldAddOutput && insertSlot < prevOutputCount) {
            for (let i = insertSlot; i < prevOutputCount; i++) {
                const links = getOutputLinks(this, i);
                if (links.length)
                    shiftedOutputLinks.push({ oldSlot: i, links });
            }
            shiftedOutputLinks.sort((a, b) => b.oldSlot - a.oldSlot);
        }
        if (this.hasShadowInputs) {
            inputs.push({ name, type, link: null, boundingRect: [0, 0, 0, 0] });
        }
        else {
            this.addInput(name, type);
        }
        moveArrayItem(inputs, prevInputCount, insertSlot);
        if (this.graph) {
            for (const { oldSlot, links } of shiftedInputLinks) {
                for (const link of links) {
                    link.target_slot = oldSlot + 1;
                }
            }
        }
        if (shouldAddOutput) {
            const output = this.addOutput(getContextOutputName(name), type);
            if (type === "COMBO" || String(type).includes(",") || Array.isArray(type)) {
                output.widget = true;
            }
            moveArrayItem(this.outputs, prevOutputCount, insertSlot);
            if (this.graph) {
                for (const { oldSlot, links } of shiftedOutputLinks) {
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
            slot: inputs[insertSlot],
        });
        this.fitSizeToWidgets();
    }
    removeContextInput(slotIndex) {
        if (slotIndex == null || slotIndex < 0)
            return;
        if (this.hasShadowInputs) {
            const inputs = this.getContextInputsList();
            if (slotIndex >= inputs.length)
                return;
            inputs.splice(slotIndex, 1);
            if (this.outputs[slotIndex]) {
                this.removeOutput(slotIndex);
            }
        }
        else if (slotIndex < this.inputs.length) {
            this.removeInput(slotIndex);
        }
        this.fitSizeToWidgets();
    }
    renameContextInput(index, newName, forceOwnBool = null) {
        const inputs = this.getContextInputsList();
        const input = inputs[index];
        if (index < 0 || !input)
            return;
        const oldName = input.name;
        newName = this.stripOwnedPrefix(newName.trim() || this.getSlotDefaultInputLabel(index));
        if (forceOwnBool === true || (this.isOwnedInput(oldName) && forceOwnBool !== false)) {
            newName = this.addOwnedPrefix(newName);
        }
        if (oldName !== newName) {
            input.name = newName;
            input.removable = this.isOwnedInput(newName);
            if (this.outputs[index]) {
                this.outputs[index].name = getContextOutputName(inputs[index].name);
            }
            this.inputsMutated({
                node: this,
                operation: InputMutationOperation.RENAMED,
                slotIndex: index,
                slot: input,
            });
        }
    }
    getSlotDefaultInputLabel(slotIndex) {
        const inputs = this.getContextInputsList();
        const input = inputs[slotIndex];
        let defaultLabel = this.stripOwnedPrefix(input.name).toLowerCase();
        return defaultLabel.toLocaleLowerCase();
    }
    inputsMutated(mutation) {
        CONTEXT_SERVICE.onInputChanges(this, mutation);
    }
    fixInputsOutputsLinkSlots() {
        const outputs = this.outputs;
        for (let index = outputs.length - 1; index > 0; index--) {
            const output = outputs[index];
            if (output) {
                output.nameLocked = true;
            }
        }
    }
    static setUp(comfyClass, nodeData) {
        RgthreeBaseServerNode.registerForOverride(comfyClass, nodeData, this);
        wait(500).then(() => {
            LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"] =
                LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"] || [];
            const comfyClassStr = comfyClass.comfyClass;
            if (comfyClassStr) {
                LiteGraph.slot_types_default_out["RGTHREE_DYNAMIC_CONTEXT"].push(comfyClassStr);
            }
        });
    }
}
