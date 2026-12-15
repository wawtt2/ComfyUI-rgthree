import { app } from "../../scripts/app.js";
import { addConnectionLayoutSupport, getOutputLinks } from "./utils.js";
import { PowerPrompt } from "./base_power_prompt.js";
import { NodeTypesString } from "./constants.js";
let nodeData = null;
app.registerExtension({
    name: "rgthree.PowerPrompt",
    async beforeRegisterNodeDef(nodeType, passedNodeData) {
        if (passedNodeData.name.includes("Power Prompt") && passedNodeData.name.includes("rgthree")) {
            nodeData = passedNodeData;
            const onNodeCreated = nodeType.prototype.onNodeCreated;
            nodeType.prototype.onNodeCreated = function () {
                onNodeCreated ? onNodeCreated.apply(this, []) : undefined;
                this.powerPrompt = new PowerPrompt(this, passedNodeData);
            };
            addConnectionLayoutSupport(nodeType, app, [
                ["Left", "Right"],
                ["Right", "Left"],
            ]);
        }
    },
    async loadedGraphNode(node) {
        if (node.type === NodeTypesString.POWER_PROMPT) {
            setTimeout(() => {
                if (node.outputs[0].type === "STRING") {
                    for (const link of getOutputLinks(node, 0)) {
                        link.origin_slot = 3;
                    }
                    node.outputs[0].type = nodeData.output[0];
                    node.outputs[0].name = nodeData.output_name[0] || node.outputs[0].type;
                    node.outputs[0].color_on = undefined;
                    node.outputs[0].color_off = undefined;
                }
            }, 50);
        }
    },
});
