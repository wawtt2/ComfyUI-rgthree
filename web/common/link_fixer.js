var IoDirection;
(function (IoDirection) {
    IoDirection[IoDirection["INPUT"] = 0] = "INPUT";
    IoDirection[IoDirection["OUTPUT"] = 1] = "OUTPUT";
})(IoDirection || (IoDirection = {}));
function toLinkData(link) {
    if (!link)
        return null;
    if (Array.isArray(link)) {
        if (link.length < 5 || link[0] == null)
            return null;
        return {
            id: link[0],
            origin_id: link[1],
            origin_slot: link[2],
            target_id: link[3],
            target_slot: link[4],
            type: link[5],
        };
    }
    if (typeof link === "object" && link.id != null) {
        return {
            id: link.id,
            origin_id: link.origin_id,
            origin_slot: Number(link.origin_slot),
            target_id: link.target_id,
            target_slot: Number(link.target_slot),
            type: link.type,
        };
    }
    return null;
}
function getLinksData(links) {
    if (!links)
        return [];
    const data = [];
    if (links instanceof Map) {
        for (const llink of links.values()) {
            const parsed = toLinkData(llink);
            if (parsed)
                data.push(parsed);
        }
        return data;
    }
    if (Array.isArray(links)) {
        for (const entry of links) {
            const parsed = toLinkData(entry);
            if (parsed)
                data.push(parsed);
        }
        return data;
    }
    for (const key in links) {
        if (!Object.prototype.hasOwnProperty.call(links, key))
            continue;
        const parsed = toLinkData(links[key]);
        if (parsed)
            data.push(parsed);
    }
    return data;
}
function linkIdsEqual(a, b) {
    return a != null && b != null && String(a) === String(b);
}
export class WorkflowLinkFixer {
    static create(graph) {
        if (typeof graph.getNodeById === "function") {
            return new WorkflowLinkFixerGraph(graph);
        }
        return new WorkflowLinkFixerSerialized(graph);
    }
    constructor(graph) {
        this.silent = false;
        this.checkedData = null;
        this.logger = console;
        this.patchedNodeSlots = {};
        this.instructions = [];
        this.graph = graph;
    }
    getNodeInputLinkId(node, slot) {
        var _a, _b;
        var _c;
        return (_c = (_b = (_a = node.inputs) === null || _a === void 0 ? void 0 : _a[slot]) === null || _b === void 0 ? void 0 : _b.link) !== null && _c !== void 0 ? _c : null;
    }
    getNodeOutputLinkIds(node, slot) {
        var _a, _b;
        return ((_b = (_a = node.outputs) === null || _a === void 0 ? void 0 : _a[slot]) === null || _b === void 0 ? void 0 : _b.links) || [];
    }
    applyInputLinkPatch(node, slot, linkIdToUse) {
        node.inputs = node.inputs || [];
        node.inputs[slot] = node.inputs[slot] || {};
        node.inputs[slot].link = linkIdToUse;
    }
    applyOutputLinkPatch(node, slot, linkId, op) {
        var _a, _b;
        if (op === "ADD") {
            node.outputs = node.outputs || [];
            node.outputs[slot] = node.outputs[slot] || {};
            node.outputs[slot].links = node.outputs[slot].links || [];
            node.outputs[slot].links.push(linkId);
        }
        else {
            const links = ((_b = (_a = node.outputs) === null || _a === void 0 ? void 0 : _a[slot]) === null || _b === void 0 ? void 0 : _b.links) || [];
            const linkIdIndex = links.findIndex((id) => linkIdsEqual(id, linkId));
            if (linkIdIndex !== -1)
                links.splice(linkIdIndex, 1);
        }
    }
    check(force = false) {
        var _a, _b;
        var _c, _d;
        if (this.checkedData && !force) {
            return { ...this.checkedData };
        }
        this.instructions = [];
        this.patchedNodeSlots = {};
        const instructions = [];
        const links = getLinksData(this.graph.links);
        links.reverse();
        for (const link of links) {
            if (!link)
                continue;
            const originNode = this.getNodeById(link.origin_id);
            const originHasLink = () => this.nodeHasLinkId(originNode, IoDirection.OUTPUT, link.origin_slot, link.id);
            const patchOrigin = (op, id = link.id) => this.getNodePatchInstruction(originNode, IoDirection.OUTPUT, link.origin_slot, id, op);
            const targetNode = this.getNodeById(link.target_id);
            const targetHasLink = () => this.nodeHasLinkId(targetNode, IoDirection.INPUT, link.target_slot, link.id);
            const targetHasAnyLink = () => this.nodeHasAnyLink(targetNode, IoDirection.INPUT, link.target_slot);
            const patchTarget = (op, id = link.id) => this.getNodePatchInstruction(targetNode, IoDirection.INPUT, link.target_slot, id, op);
            const originLog = `origin(${link.origin_id}).outputs[${link.origin_slot}].links`;
            const targetLog = `target(${link.target_id}).inputs[${link.target_slot}].link`;
            if (!originNode || !targetNode) {
                if (!originNode && !targetNode) {
                }
                else if (!originNode && targetNode) {
                    this.log(`Link ${link.id} is funky... ` +
                        `origin ${link.origin_id} does not exist, but target ${link.target_id} does.`);
                    if (targetHasLink()) {
                        this.log(` > [PATCH] ${targetLog} does have link, will remove the inputs' link first.`);
                        instructions.push(patchTarget("REMOVE", -1));
                    }
                }
                else if (!targetNode && originNode) {
                    this.log(`Link ${link.id} is funky... ` +
                        `target ${link.target_id} does not exist, but origin ${link.origin_id} does.`);
                    if (originHasLink()) {
                        this.log(` > [PATCH] Origin's links' has ${link.id}; will remove the link first.`);
                        instructions.push(patchOrigin("REMOVE"));
                    }
                }
                continue;
            }
            if (link.target_slot < 0 ||
                link.target_slot >= ((_c = (_a = targetNode.inputs) === null || _a === void 0 ? void 0 : _a.length) !== null && _c !== void 0 ? _c : 0) ||
                link.origin_slot < 0 ||
                link.origin_slot >= ((_d = (_b = originNode.outputs) === null || _b === void 0 ? void 0 : _b.length) !== null && _d !== void 0 ? _d : 0)) {
                continue;
            }
            if (targetHasLink() || originHasLink()) {
                if (!originHasLink()) {
                    this.log(`${link.id} is funky... ${originLog} does NOT contain it, but ${targetLog} does.`);
                    this.log(` > [PATCH] Attempt a fix by adding this ${link.id} to ${originLog}.`);
                    instructions.push(patchOrigin("ADD"));
                }
                else if (!targetHasLink()) {
                    this.log(`${link.id} is funky... ${targetLog} is NOT correct (is ${this.getNodeInputLinkId(targetNode, link.target_slot)}), but ${originLog} contains it`);
                    if (!targetHasAnyLink()) {
                        this.log(` > [PATCH] ${targetLog} is not defined, will set to ${link.id}.`);
                        let instruction = patchTarget("ADD");
                        if (!instruction) {
                            this.log(` > [PATCH] Nvm, ${targetLog} already patched. Removing ${link.id} from ${originLog}.`);
                            instruction = patchOrigin("REMOVE");
                        }
                        instructions.push(instruction);
                    }
                    else {
                        this.log(` > [PATCH] ${targetLog} is defined, removing ${link.id} from ${originLog}.`);
                        instructions.push(patchOrigin("REMOVE"));
                    }
                }
            }
        }
        for (let link of links) {
            if (!link)
                continue;
            const originNode = this.getNodeById(link.origin_id);
            const targetNode = this.getNodeById(link.target_id);
            if (!originNode && !targetNode) {
                instructions.push({
                    op: "DELETE",
                    linkId: link.id,
                    reason: `Both nodes #${link.origin_id} & #${link.target_id} are removed`,
                });
            }
            if ((!originNode ||
                !this.nodeHasLinkId(originNode, IoDirection.OUTPUT, link.origin_slot, link.id)) &&
                (!targetNode ||
                    !this.nodeHasLinkId(targetNode, IoDirection.INPUT, link.target_slot, link.id))) {
                instructions.push({
                    op: "DELETE",
                    linkId: link.id,
                    reason: `both origin node #${link.origin_id} ` +
                        `${!originNode ? "is removed" : `is missing link id output slot ${link.origin_slot}`}` +
                        `and target node #${link.target_id} ` +
                        `${!targetNode ? "is removed" : `is missing link id input slot ${link.target_slot}`}.`,
                });
                continue;
            }
        }
        const seenDeleteIds = new Set();
        this.instructions = instructions.filter((i) => {
            if (!i)
                return false;
            if (i.op === "DELETE") {
                const key = String(i.linkId);
                if (seenDeleteIds.has(key))
                    return false;
                seenDeleteIds.add(key);
            }
            return true;
        });
        this.checkedData = {
            hasBadLinks: !!this.instructions.length,
            graph: this.graph,
            patches: this.instructions.filter((i) => !!i.node)
                .length,
            deletes: this.instructions.filter((i) => i.op === "DELETE").length,
        };
        return { ...this.checkedData };
    }
    fix(force = false, times) {
        var _a;
        var _b, _c, _d;
        if (!this.checkedData || force) {
            this.check(force);
        }
        let patches = 0;
        let deletes = 0;
        for (const instruction of this.instructions) {
            if (instruction.node) {
                const { node: rawNode, slot, linkIdToUse, dir, op } = instruction;
                const node = rawNode;
                if (dir == IoDirection.INPUT) {
                    const old = this.getNodeInputLinkId(node, slot);
                    this.applyInputLinkPatch(node, slot, linkIdToUse);
                    this.log(`Node #${node.id}: Set link ${linkIdToUse} to input slot ${slot} (was ${old})`);
                }
                else if (op === "ADD" && linkIdToUse != null) {
                    this.applyOutputLinkPatch(node, slot, linkIdToUse, "ADD");
                    this.log(`Node #${node.id}: Add link ${linkIdToUse} to output slot #${slot}`);
                }
                else if (op === "REMOVE" && linkIdToUse != null) {
                    if (((_a = node.outputs) === null || _a === void 0 ? void 0 : _a[slot]) == null) {
                        this.log(`Node #${node.id}: Couldn't remove link ${linkIdToUse} from output slot #${slot}` +
                            ` because it didn't exist.`);
                    }
                    else {
                        this.applyOutputLinkPatch(node, slot, linkIdToUse, "REMOVE");
                        this.log(`Node #${node.id}: Remove link ${linkIdToUse} from output slot #${slot}`);
                    }
                }
                else {
                    throw new Error("Unhandled Node Instruction");
                }
                patches++;
            }
            else if (instruction.op === "DELETE") {
                const wasDeleted = this.deleteGraphLink(instruction.linkId);
                if (wasDeleted === true) {
                    this.log(`Link #${instruction.linkId}: Removed workflow link b/c ${instruction.reason}`);
                }
                else {
                    this.log(`Error Link #${instruction.linkId} was not removed!`);
                }
                deletes += wasDeleted ? 1 : 0;
            }
            else {
                throw new Error("Unhandled Instruction");
            }
        }
        const newCheck = this.check(true);
        times = times == null ? 5 : times;
        let newFix = null;
        if (newCheck.hasBadLinks && times > 0) {
            newFix = this.fix(true, times - 1);
        }
        return {
            hasBadLinks: (_b = newFix === null || newFix === void 0 ? void 0 : newFix.hasBadLinks) !== null && _b !== void 0 ? _b : newCheck.hasBadLinks,
            graph: this.graph,
            patches: patches + ((_c = newFix === null || newFix === void 0 ? void 0 : newFix.patches) !== null && _c !== void 0 ? _c : 0),
            deletes: deletes + ((_d = newFix === null || newFix === void 0 ? void 0 : newFix.deletes) !== null && _d !== void 0 ? _d : 0),
        };
    }
    log(...args) {
        if (this.silent)
            return;
        this.logger.log(...args);
    }
    getNodePatchInstruction(node, ioDir, slot, linkId, op) {
        var _a, _b;
        const nodeId = node.id;
        this.patchedNodeSlots[nodeId] = this.patchedNodeSlots[nodeId] || {};
        const patchedNode = this.patchedNodeSlots[nodeId];
        if (ioDir == IoDirection.INPUT) {
            patchedNode["inputs"] = patchedNode["inputs"] || {};
            if (patchedNode["inputs"][slot] !== undefined) {
                this.log(` > Already set ${nodeId}.inputs[${slot}] to ${patchedNode["inputs"][slot]} Skipping.`);
                return null;
            }
            let linkIdToUse = op === "REMOVE" ? null : linkId;
            patchedNode["inputs"][slot] = linkIdToUse;
            return { node, dir: ioDir, op, slot, linkId, linkIdToUse };
        }
        patchedNode["outputs"] = patchedNode["outputs"] || {};
        patchedNode["outputs"][slot] = patchedNode["outputs"][slot] || {
            links: [...(((_b = (_a = node.outputs) === null || _a === void 0 ? void 0 : _a[slot]) === null || _b === void 0 ? void 0 : _b.links) || [])],
            changes: {},
        };
        if (patchedNode["outputs"][slot]["changes"][linkId] !== undefined) {
            this.log(` > Already set ${nodeId}.outputs[${slot}] to ${patchedNode["outputs"][slot]}! Skipping.`);
            return null;
        }
        patchedNode["outputs"][slot]["changes"][linkId] = op;
        if (op === "ADD") {
            let linkIdIndex = patchedNode["outputs"][slot]["links"].indexOf(linkId);
            if (linkIdIndex !== -1) {
                this.log(` > Hmmm.. asked to add ${linkId} but it is already in list...`);
                return null;
            }
            patchedNode["outputs"][slot]["links"].push(linkId);
            return { node, dir: ioDir, op, slot, linkId, linkIdToUse: linkId };
        }
        let linkIdIndex = patchedNode["outputs"][slot]["links"].indexOf(linkId);
        if (linkIdIndex === -1) {
            this.log(` > Hmmm.. asked to remove ${linkId} but it doesn't exist...`);
            return null;
        }
        patchedNode["outputs"][slot]["links"].splice(linkIdIndex, 1);
        return { node, dir: ioDir, op, slot, linkId, linkIdToUse: linkId };
    }
    nodeHasLinkId(node, ioDir, slot, linkId) {
        var _a, _b, _c, _d, _e, _f;
        const nodeId = node.id;
        if (ioDir === IoDirection.INPUT) {
            if (((_b = (_a = this.patchedNodeSlots[nodeId]) === null || _a === void 0 ? void 0 : _a["inputs"]) === null || _b === void 0 ? void 0 : _b[slot]) !== undefined) {
                return linkIdsEqual(this.patchedNodeSlots[nodeId]["inputs"][slot], linkId);
            }
            return linkIdsEqual(this.getNodeInputLinkId(node, slot), linkId);
        }
        if (((_f = (_e = (_d = (_c = this.patchedNodeSlots[nodeId]) === null || _c === void 0 ? void 0 : _c["outputs"]) === null || _d === void 0 ? void 0 : _d[slot]) === null || _e === void 0 ? void 0 : _e["changes"]) === null || _f === void 0 ? void 0 : _f[linkId]) !== undefined) {
            const list = this.patchedNodeSlots[nodeId]["outputs"][slot].links;
            return list.some((id) => linkIdsEqual(id, linkId));
        }
        return this.getNodeOutputLinkIds(node, slot).some((id) => linkIdsEqual(id, linkId));
    }
    nodeHasAnyLink(node, ioDir, slot) {
        var _a, _b, _c, _d, _e;
        const nodeId = node.id;
        if (ioDir === IoDirection.INPUT) {
            if (((_a = this.patchedNodeSlots[nodeId]) === null || _a === void 0 ? void 0 : _a["inputs"]) && slot in this.patchedNodeSlots[nodeId]["inputs"]) {
                return this.patchedNodeSlots[nodeId]["inputs"][slot] != null;
            }
            return this.getNodeInputLinkId(node, slot) != null;
        }
        if (((_d = (_c = (_b = this.patchedNodeSlots[nodeId]) === null || _b === void 0 ? void 0 : _b["outputs"]) === null || _c === void 0 ? void 0 : _c[slot]) === null || _d === void 0 ? void 0 : _d["changes"]) !== undefined) {
            return !!((_e = this.patchedNodeSlots[nodeId]["outputs"][slot].links) === null || _e === void 0 ? void 0 : _e.length);
        }
        return this.getNodeOutputLinkIds(node, slot).length > 0;
    }
}
class WorkflowLinkFixerSerialized extends WorkflowLinkFixer {
    constructor(graph) {
        super(graph);
    }
    getNodeById(id) {
        var _a;
        return (_a = this.graph.nodes.find((node) => String(node.id) === String(id))) !== null && _a !== void 0 ? _a : null;
    }
    fix(force = false, times) {
        const ret = super.fix(force, times);
        this.graph.links = (this.graph.links || []).filter((l) => !!l);
        return ret;
    }
    deleteGraphLink(id) {
        const idx = (this.graph.links || []).findIndex((l) => l && (l[0] === id || l.id === id));
        if (idx === -1) {
            return `Link #${id} not found in workflow links.`;
        }
        (this.graph.links || []).splice(idx, 1);
        return true;
    }
}
class WorkflowLinkFixerGraph extends WorkflowLinkFixer {
    constructor(graph) {
        super(graph);
    }
    getNodeById(id) {
        var _a;
        return (_a = this.graph.getNodeById(id)) !== null && _a !== void 0 ? _a : null;
    }
    getNodeInputLinkId(node, slot) {
        var _a, _b;
        var _c, _d;
        if (!this.graph || slot < 0 || slot >= ((_c = (_a = node.inputs) === null || _a === void 0 ? void 0 : _a.length) !== null && _c !== void 0 ? _c : 0))
            return null;
        if (typeof node.getInputLink === "function") {
            return (_d = (_b = node.getInputLink(slot)) === null || _b === void 0 ? void 0 : _b.id) !== null && _d !== void 0 ? _d : null;
        }
        return null;
    }
    getNodeOutputLinkIds(node, slot) {
        var _a, _b, _c;
        var _d;
        if (!this.graph || slot < 0 || slot >= ((_d = (_a = node.outputs) === null || _a === void 0 ? void 0 : _a.length) !== null && _d !== void 0 ? _d : 0))
            return [];
        const ids = [];
        for (const link of getLinksData(this.graph.links)) {
            if (String(link.origin_id) === String(node.id) &&
                Number(link.origin_slot) === slot &&
                ((_c = (_b = this.graph).getLink) === null || _c === void 0 ? void 0 : _c.call(_b, link.id))) {
                ids.push(link.id);
            }
        }
        return ids;
    }
    check(force = false) {
        var _a, _b;
        var _c, _d;
        if (this.checkedData && !force) {
            return { ...this.checkedData };
        }
        const instructions = [];
        const seenIds = new Set();
        const occupiedInputs = new Set();
        for (const link of getLinksData(this.graph.links)) {
            const idKey = String(link.id);
            if (seenIds.has(idKey)) {
                instructions.push({
                    op: "DELETE",
                    linkId: link.id,
                    reason: `Duplicate link id #${link.id} in graph links`,
                });
                continue;
            }
            seenIds.add(idKey);
            const originNode = this.getNodeById(link.origin_id);
            const targetNode = this.getNodeById(link.target_id);
            const originOk = !!originNode &&
                Number.isInteger(link.origin_slot) &&
                link.origin_slot >= 0 &&
                link.origin_slot < ((_c = (_a = originNode.outputs) === null || _a === void 0 ? void 0 : _a.length) !== null && _c !== void 0 ? _c : 0);
            const targetOk = !!targetNode &&
                Number.isInteger(link.target_slot) &&
                link.target_slot >= 0 &&
                link.target_slot < ((_d = (_b = targetNode.inputs) === null || _b === void 0 ? void 0 : _b.length) !== null && _d !== void 0 ? _d : 0);
            if (!originOk || !targetOk) {
                instructions.push({
                    op: "DELETE",
                    linkId: link.id,
                    reason: `Link #${link.id} references missing node or out-of-range slot ` +
                        `(origin ${link.origin_id}:${link.origin_slot}, target ${link.target_id}:${link.target_slot})`,
                });
                continue;
            }
            const inputKey = `${targetNode.id}:${link.target_slot}`;
            if (occupiedInputs.has(inputKey)) {
                instructions.push({
                    op: "DELETE",
                    linkId: link.id,
                    reason: `Multiple links target input slot ${inputKey}`,
                });
                continue;
            }
            occupiedInputs.add(inputKey);
        }
        this.instructions = instructions;
        this.patchedNodeSlots = {};
        this.checkedData = {
            hasBadLinks: !!instructions.length,
            graph: this.graph,
            patches: 0,
            deletes: instructions.length,
        };
        return { ...this.checkedData };
    }
    deleteGraphLink(id) {
        var _a, _b, _c;
        var _d;
        const link = (_d = (typeof this.graph.getLink === "function"
            ? this.graph.getLink(id)
            : null)) !== null && _d !== void 0 ? _d : (typeof ((_a = this.graph.links) === null || _a === void 0 ? void 0 : _a.get) === "function"
            ? this.graph.links.get(id)
            : (_b = this.graph.links) === null || _b === void 0 ? void 0 : _b[id]);
        if (!link) {
            return `Link #${id} not found in workflow links.`;
        }
        try {
            if (typeof link.disconnect === "function") {
                link.disconnect(this.graph);
            }
            else if (typeof this.graph.removeLink === "function") {
                this.graph.removeLink(id);
            }
            else if (typeof ((_c = this.graph.links) === null || _c === void 0 ? void 0 : _c.delete) === "function") {
                this.graph.links.delete(id);
            }
            else {
                delete this.graph.links[id];
            }
            return true;
        }
        catch (err) {
            return `Link #${id} failed to delete: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
        }
    }
}
