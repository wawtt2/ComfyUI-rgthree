import type {
  LGraph,
  LGraphNode,
  LLink,
  ISlotType,
  INodeOutputSlot,
  INodeInputSlot,
  LinkId,
  NodeId,
} from "@comfyorg/frontend";
import type {ComfyWorkflowJSON} from "typings/comfy.js";

/**
 * The bad links data returned from either a fixer `check()`, or the results of a `fix()` call.
 */
export interface BadLinksData<T = ComfyWorkflowJSON | LGraph> {
  hasBadLinks: boolean;
  graph: T;
  patches: number;
  deletes: number;
}

enum IoDirection {
  INPUT,
  OUTPUT,
}

/**
 * Data interface that mimics a nodes `inputs` and `outputs` holding the _to be_ mutated node data
 * during a check.
 */
interface PatchedNodeSlots {
  [nodeId: string]: {
    inputs?: {[slot: number]: number | null};
    outputs?: {
      [slots: number]: {
        links: number[];
        changes: {[linkId: LinkId]: "ADD" | "REMOVE"};
      };
    };
  };
}

/**
 * Link data derived from either a ComfyWorkflowJSON or LGraph `links` property.
 */
interface LinkData {
  id: LinkId;
  origin_id: NodeId;
  origin_slot: number;
  target_id: NodeId;
  target_slot: number;
  type: ISlotType;
}

/**
 * Returns a list of links data for the given links type; either from an LGraph or SerializedGraph.
 */
function toLinkData(link: any): LinkData | null {
  if (!link) return null;
  if (Array.isArray(link)) {
    if (link.length < 5 || link[0] == null) return null;
    return {
      id: link[0] as LinkId,
      origin_id: link[1] as NodeId,
      origin_slot: link[2] as number,
      target_id: link[3] as NodeId,
      target_slot: link[4] as number,
      type: link[5] as ISlotType,
    };
  }
  if (typeof link === "object" && link.id != null) {
    return {
      id: link.id as LinkId,
      origin_id: link.origin_id as NodeId,
      origin_slot: Number(link.origin_slot),
      target_id: link.target_id as NodeId,
      target_slot: Number(link.target_slot),
      type: link.type as ISlotType,
    };
  }
  return null;
}

function getLinksData(
  links: ComfyWorkflowJSON["links"] | LGraph["links"] | {[key: string]: LLink},
): LinkData[] {
  if (!links) return [];
  const data: LinkData[] = [];
  if (links instanceof Map) {
    for (const llink of links.values()) {
      const parsed = toLinkData(llink);
      if (parsed) data.push(parsed);
    }
    return data;
  }
  // Handle both arrays of tuples and arrays of LLink/serialized link objects.
  if (Array.isArray(links)) {
    for (const entry of links) {
      const parsed = toLinkData(entry);
      if (parsed) data.push(parsed);
    }
    return data;
  }
  for (const key in links) {
    if (!Object.prototype.hasOwnProperty.call(links, key)) continue;
    const parsed = toLinkData((links as any)[key]);
    if (parsed) data.push(parsed);
  }
  return data;
}

function linkIdsEqual(a: unknown, b: unknown) {
  return a != null && b != null && String(a) === String(b);
}

/** The instruction data for fixing a node's inputs or outputs. */
interface WorkflowLinkFixerNodeInstruction {
  node: ComfyWorkflowJSON["nodes"][0] | LGraphNode;
  op: "REMOVE" | "ADD";
  dir: IoDirection;
  slot: number;
  linkId: LinkId;
  linkIdToUse: LinkId | null;
}

/** The instruction data for fixing a link from a workflow links. */
interface WorkflowLinkFixerLinksInstruction {
  op: "DELETE";
  linkId: LinkId;
  reason: string;
}

type WorkflowLinkFixerInstruction =
  | WorkflowLinkFixerNodeInstruction
  | WorkflowLinkFixerLinksInstruction;

/**
 * The WorkflowLinkFixer for either ComfyWorkflowJSON or a live LGraph.
 *
 * Use `WorkflowLinkFixer.create(graph: ComfyWorkflowJSON | LGraph)` to create a new instance.
 */
export abstract class WorkflowLinkFixer<
  G extends ComfyWorkflowJSON | LGraph,
  N extends ComfyWorkflowJSON["nodes"][0] | LGraphNode,
> {
  silent: boolean = false;
  checkedData: BadLinksData<G> | null = null;

  protected logger: {log: (...args: any[]) => void} = console;
  protected graph: G;
  protected patchedNodeSlots: PatchedNodeSlots = {};
  protected instructions: WorkflowLinkFixerInstruction[] = [];

  /**
   * Creates the WorkflowLinkFixer for the given graph type.
   */
  static create(graph: ComfyWorkflowJSON): WorkflowLinkFixerSerialized;
  static create(graph: LGraph): WorkflowLinkFixerGraph;
  static create(
    graph: ComfyWorkflowJSON | LGraph,
  ): WorkflowLinkFixerSerialized | WorkflowLinkFixerGraph {
    if (typeof (graph as LGraph).getNodeById === "function") {
      return new WorkflowLinkFixerGraph(graph as LGraph);
    }
    return new WorkflowLinkFixerSerialized(graph as ComfyWorkflowJSON);
  }

  protected constructor(graph: G) {
    this.graph = graph;
  }

  abstract getNodeById(id: NodeId): N | null;
  abstract deleteGraphLink(id: LinkId): true | string;

  /**
   * Reads an input slot's link id. On serialized JSON these are plain properties; the live LGraph
   * subclass overrides this so deprecated linkStore-backed `input.link` getters are never touched.
   */
  protected getNodeInputLinkId(node: N, slot: number): LinkId | null {
    return (node.inputs?.[slot] as any)?.link ?? null;
  }

  /** See `getNodeInputLinkId`; plain property read for serialized data only. */
  protected getNodeOutputLinkIds(node: N, slot: number): LinkId[] {
    return ((node.outputs?.[slot] as any)?.links as LinkId[] | undefined) || [];
  }

  /** Applies input slot mirror changes on serialized workflow JSON. */
  protected applyInputLinkPatch(node: N, slot: number, linkIdToUse: LinkId | null) {
    node.inputs = node.inputs || [];
    node.inputs[slot] = node.inputs[slot] || ({} as any);
    (node.inputs[slot] as any).link = linkIdToUse;
  }

  /** Applies output slot mirror changes on serialized workflow JSON. */
  protected applyOutputLinkPatch(node: N, slot: number, linkId: LinkId, op: "ADD" | "REMOVE") {
    if (op === "ADD") {
      node.outputs = node.outputs || [];
      node.outputs[slot] = node.outputs[slot] || ({} as any);
      (node.outputs[slot] as any).links = (node.outputs[slot] as any).links || [];
      (node.outputs[slot] as any).links.push(linkId);
    } else {
      const links = ((node.outputs?.[slot] as any)?.links as LinkId[]) || [];
      const linkIdIndex = links.findIndex((id) => linkIdsEqual(id, linkId));
      if (linkIdIndex !== -1) links.splice(linkIdIndex, 1);
    }
  }

  /**
   * Checks the current graph data for any bad links.
   */
  check(force: boolean = false): BadLinksData<G> {
    if (this.checkedData && !force) {
      return {...this.checkedData};
    }
    this.instructions = [];
    this.patchedNodeSlots = {};

    const instructions: (WorkflowLinkFixerInstruction | null)[] = [];

    const links: LinkData[] = getLinksData(this.graph.links);
    links.reverse();
    for (const link of links) {
      if (!link) continue;

      const originNode = this.getNodeById(link.origin_id);
      const originHasLink = () =>
        this.nodeHasLinkId(originNode!, IoDirection.OUTPUT, link.origin_slot, link.id);
      const patchOrigin = (op: "ADD" | "REMOVE", id = link.id) =>
        this.getNodePatchInstruction(originNode!, IoDirection.OUTPUT, link.origin_slot, id, op);

      const targetNode = this.getNodeById(link.target_id);
      const targetHasLink = () =>
        this.nodeHasLinkId(targetNode!, IoDirection.INPUT, link.target_slot, link.id);
      const targetHasAnyLink = () =>
        this.nodeHasAnyLink(targetNode!, IoDirection.INPUT, link.target_slot);
      const patchTarget = (op: "ADD" | "REMOVE", id = link.id) =>
        this.getNodePatchInstruction(targetNode!, IoDirection.INPUT, link.target_slot, id, op);

      const originLog = `origin(${link.origin_id}).outputs[${link.origin_slot}].links`;
      const targetLog = `target(${link.target_id}).inputs[${link.target_slot}].link`;

      if (!originNode || !targetNode) {
        if (!originNode && !targetNode) {
          // This can fall through and continue; we remove it after this loop.
        } else if (!originNode && targetNode) {
          this.log(
            `Link ${link.id} is funky... ` +
              `origin ${link.origin_id} does not exist, but target ${link.target_id} does.`,
          );
          if (targetHasLink()) {
            this.log(` > [PATCH] ${targetLog} does have link, will remove the inputs' link first.`);
            instructions.push(patchTarget("REMOVE", -1 as LinkId));
          }
        } else if (!targetNode && originNode) {
          this.log(
            `Link ${link.id} is funky... ` +
              `target ${link.target_id} does not exist, but origin ${link.origin_id} does.`,
          );
          if (originHasLink()) {
            this.log(` > [PATCH] Origin's links' has ${link.id}; will remove the link first.`);
            instructions.push(patchOrigin("REMOVE"));
          }
        }
        continue;
      }

      // Out-of-range slot indices cannot be meaningfully patched into node slot mirrors.
      if (
        link.target_slot < 0 ||
        link.target_slot >= (targetNode.inputs?.length ?? 0) ||
        link.origin_slot < 0 ||
        link.origin_slot >= (originNode.outputs?.length ?? 0)
      ) {
        continue;
      }

      if (targetHasLink() || originHasLink()) {
        if (!originHasLink()) {
          this.log(
            `${link.id} is funky... ${originLog} does NOT contain it, but ${targetLog} does.`,
          );
          this.log(` > [PATCH] Attempt a fix by adding this ${link.id} to ${originLog}.`);
          instructions.push(patchOrigin("ADD"));
        } else if (!targetHasLink()) {
          this.log(
            `${link.id} is funky... ${targetLog} is NOT correct (is ${this.getNodeInputLinkId(
              targetNode,
              link.target_slot,
            )}), but ${originLog} contains it`,
          );
          if (!targetHasAnyLink()) {
            this.log(` > [PATCH] ${targetLog} is not defined, will set to ${link.id}.`);
            let instruction = patchTarget("ADD");
            if (!instruction) {
              this.log(
                ` > [PATCH] Nvm, ${targetLog} already patched. Removing ${link.id} from ${originLog}.`,
              );
              instruction = patchOrigin("REMOVE");
            }
            instructions.push(instruction);
          } else {
            this.log(` > [PATCH] ${targetLog} is defined, removing ${link.id} from ${originLog}.`);
            instructions.push(patchOrigin("REMOVE"));
          }
        }
      }
    }

    // Now that we've cleaned up the inputs, outputs, run through it looking for dangling links.,
    for (let link of links) {
      if (!link) continue;
      const originNode = this.getNodeById(link.origin_id);
      const targetNode = this.getNodeById(link.target_id);
      if (!originNode && !targetNode) {
        instructions.push({
          op: "DELETE",
          linkId: link.id,
          reason: `Both nodes #${link.origin_id} & #${link.target_id} are removed`,
        });
      }
      // Now that we've manipulated the linking, check again if they both exist.
      if (
        (!originNode ||
          !this.nodeHasLinkId(originNode, IoDirection.OUTPUT, link.origin_slot, link.id)) &&
        (!targetNode ||
          !this.nodeHasLinkId(targetNode, IoDirection.INPUT, link.target_slot, link.id))
      ) {
        instructions.push({
          op: "DELETE",
          linkId: link.id,
          reason:
            `both origin node #${link.origin_id} ` +
            `${!originNode ? "is removed" : `is missing link id output slot ${link.origin_slot}`}` +
            `and target node #${link.target_id} ` +
            `${!targetNode ? "is removed" : `is missing link id input slot ${link.target_slot}`}.`,
        });
        continue;
      }
    }

    // Deduplicate DELETE instructions by link id so each link is only deleted once.
    const seenDeleteIds = new Set<string>();
    this.instructions = instructions.filter((i): i is WorkflowLinkFixerInstruction => {
      if (!i) return false;
      if (i.op === "DELETE") {
        const key = String(i.linkId);
        if (seenDeleteIds.has(key)) return false;
        seenDeleteIds.add(key);
      }
      return true;
    });
    this.checkedData = {
      hasBadLinks: !!this.instructions.length,
      graph: this.graph,
      patches: this.instructions.filter((i) => !!(i as WorkflowLinkFixerNodeInstruction).node)
        .length,
      deletes: this.instructions.filter((i) => i.op === "DELETE").length,
    };
    return {...this.checkedData};
  }

  /**
   * Fixes a checked graph by running through the instructions generated during the check run. Also
   * double-checks for inconsistencies after the fix, recursively calling itself up to five times
   * before giving up.
   */
  fix(force: boolean = false, times?: number): BadLinksData<G> {
    if (!this.checkedData || force) {
      this.check(force);
    }
    let patches = 0;
    let deletes = 0;
    for (const instruction of this.instructions) {
      if ((instruction as WorkflowLinkFixerNodeInstruction).node) {
        const {node: rawNode, slot, linkIdToUse, dir, op} =
          instruction as WorkflowLinkFixerNodeInstruction;
        const node = rawNode as N;
        if (dir == IoDirection.INPUT) {
          const old = this.getNodeInputLinkId(node, slot);
          this.applyInputLinkPatch(node, slot, linkIdToUse);
          this.log(`Node #${node.id}: Set link ${linkIdToUse} to input slot ${slot} (was ${old})`);
        } else if (op === "ADD" && linkIdToUse != null) {
          this.applyOutputLinkPatch(node, slot, linkIdToUse, "ADD");
          this.log(`Node #${node.id}: Add link ${linkIdToUse} to output slot #${slot}`);
        } else if (op === "REMOVE" && linkIdToUse != null) {
          if (node.outputs?.[slot] == null) {
            this.log(
              `Node #${node.id}: Couldn't remove link ${linkIdToUse} from output slot #${slot}` +
                ` because it didn't exist.`,
            );
          } else {
            this.applyOutputLinkPatch(node, slot, linkIdToUse, "REMOVE");
            this.log(`Node #${node.id}: Remove link ${linkIdToUse} from output slot #${slot}`);
          }
        } else {
          throw new Error("Unhandled Node Instruction");
        }
        patches++;
      } else if (instruction.op === "DELETE") {
        const wasDeleted = this.deleteGraphLink(instruction.linkId);
        if (wasDeleted === true) {
          this.log(`Link #${instruction.linkId}: Removed workflow link b/c ${instruction.reason}`);
        } else {
          this.log(`Error Link #${instruction.linkId} was not removed!`);
        }
        deletes += wasDeleted ? 1 : 0;
      } else {
        throw new Error("Unhandled Instruction");
      }
    }

    const newCheck = this.check(true);
    times = times == null ? 5 : times;
    let newFix = null;
    // If we still have bad links, then recurse (up to five times).
    if (newCheck.hasBadLinks && times > 0) {
      newFix = this.fix(true, times - 1);
    }

    return {
      hasBadLinks: newFix?.hasBadLinks ?? newCheck.hasBadLinks,
      graph: this.graph,
      patches: patches + (newFix?.patches ?? 0),
      deletes: deletes + (newFix?.deletes ?? 0),
    };
  }

  /** Logs if not silent. */
  protected log(...args: any[]) {
    if (this.silent) return;
    this.logger.log(...args);
  }

  /**
   * Patches a node for a check run, returning the instruction that would be made.
   */
  private getNodePatchInstruction(
    node: N,
    ioDir: IoDirection,
    slot: number,
    linkId: LinkId,
    op: "ADD" | "REMOVE",
  ): WorkflowLinkFixerNodeInstruction | null {
    const nodeId = node.id;
    this.patchedNodeSlots[nodeId] = this.patchedNodeSlots[nodeId] || {};
    const patchedNode = this.patchedNodeSlots[nodeId];
    if (ioDir == IoDirection.INPUT) {
      patchedNode["inputs"] = patchedNode["inputs"] || {};
      // We can set to null (delete), so undefined means we haven't set it at all.
      if (patchedNode["inputs"][slot] !== undefined) {
        this.log(
          ` > Already set ${nodeId}.inputs[${slot}] to ${patchedNode["inputs"][slot]} Skipping.`,
        );
        return null;
      }
      let linkIdToUse = op === "REMOVE" ? null : linkId;
      patchedNode["inputs"][slot] = linkIdToUse;
      return {node, dir: ioDir, op, slot, linkId, linkIdToUse};
    }

    patchedNode["outputs"] = patchedNode["outputs"] || {};
    patchedNode["outputs"][slot] = patchedNode["outputs"][slot] || {
      links: [...(node.outputs?.[slot]?.links || [])],
      changes: {},
    };
    if (patchedNode["outputs"][slot]["changes"][linkId] !== undefined) {
      this.log(
        ` > Already set ${nodeId}.outputs[${slot}] to ${patchedNode["outputs"][slot]}! Skipping.`,
      );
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
      return {node, dir: ioDir, op, slot, linkId, linkIdToUse: linkId};
    }

    let linkIdIndex = patchedNode["outputs"][slot]["links"].indexOf(linkId);
    if (linkIdIndex === -1) {
      this.log(` > Hmmm.. asked to remove ${linkId} but it doesn't exist...`);
      return null;
    }
    patchedNode["outputs"][slot]["links"].splice(linkIdIndex, 1);
    return {node, dir: ioDir, op, slot, linkId, linkIdToUse: linkId};
  }

  /** Checks if a node (or patched data) has a linkId. */
  private nodeHasLinkId(node: N, ioDir: IoDirection, slot: number, linkId: LinkId) {
    const nodeId = node.id;
    if (ioDir === IoDirection.INPUT) {
      if (this.patchedNodeSlots[nodeId]?.["inputs"]?.[slot] !== undefined) {
        return linkIdsEqual(this.patchedNodeSlots[nodeId]["inputs"][slot], linkId);
      }
      return linkIdsEqual(this.getNodeInputLinkId(node, slot), linkId);
    }
    if (this.patchedNodeSlots[nodeId]?.["outputs"]?.[slot]?.["changes"]?.[linkId] !== undefined) {
      const list = this.patchedNodeSlots[nodeId]["outputs"][slot].links;
      return list.some((id) => linkIdsEqual(id, linkId));
    }
    return this.getNodeOutputLinkIds(node, slot).some((id) => linkIdsEqual(id, linkId));
  }

  /** Checks if a node (or patched data) has a linkId. */
  private nodeHasAnyLink(node: N, ioDir: IoDirection, slot: number) {
    // Patched data should be canonical. We can double check if fixing too.
    const nodeId = node.id;
    if (ioDir === IoDirection.INPUT) {
      if (this.patchedNodeSlots[nodeId]?.["inputs"] && slot in this.patchedNodeSlots[nodeId]["inputs"]!) {
        return this.patchedNodeSlots[nodeId]["inputs"][slot] != null;
      }
      return this.getNodeInputLinkId(node, slot) != null;
    }
    if (this.patchedNodeSlots[nodeId]?.["outputs"]?.[slot]?.["changes"] !== undefined) {
      return !!this.patchedNodeSlots[nodeId]["outputs"][slot].links?.length;
    }
    return this.getNodeOutputLinkIds(node, slot).length > 0;
  }
}

/**
 * A WorkflowLinkFixer for serialized data.
 */
class WorkflowLinkFixerSerialized extends WorkflowLinkFixer<ComfyWorkflowJSON, ComfyWorkflowJSON["nodes"][0]> {
  constructor(graph: ComfyWorkflowJSON) {
    super(graph);
  }

  getNodeById(id: NodeId) {
    return this.graph.nodes.find((node) => String(node.id) === String(id)) ?? null;
  }

  override fix(force: boolean = false, times?: number) {
    const ret = super.fix(force, times);
    // If we're a serialized graph, we can filter out the links because it's just an array.
    // Not sure why, but have to cast the links as itself to stop TS from complaining here.
    this.graph.links = (this.graph.links || []).filter((l) => !!l) as ComfyWorkflowJSON["links"];
    return ret;
  }

  deleteGraphLink(id: LinkId) {
    // Sometimes we got objects instead of serializzed array for links if passed after ComfyUI's
    // loadGraphData modifies the data. Let's find the id handling the bastardized objects just in
    // case.
    const idx = (this.graph.links || []).findIndex((l) => l && (l[0] === id || (l as any).id === id));
    if (idx === -1) {
      return `Link #${id} not found in workflow links.`;
    }
    (this.graph.links || []).splice(idx, 1);
    return true;
  }
}

/**
 * A WorkflowLinkFixer for live LGraph data.
 */
class WorkflowLinkFixerGraph extends WorkflowLinkFixer<LGraph, LGraphNode> {
  constructor(graph: LGraph) {
    super(graph);
  }

  override getNodeById(id: NodeId) {
    return this.graph.getNodeById(id) ?? null;
  }

  protected override getNodeInputLinkId(node: LGraphNode, slot: number): LinkId | null {
    if (!this.graph || slot < 0 || slot >= (node.inputs?.length ?? 0)) return null;
    if (typeof node.getInputLink === "function") {
      return node.getInputLink(slot)?.id ?? null;
    }
    return null;
  }

  protected override getNodeOutputLinkIds(node: LGraphNode, slot: number): LinkId[] {
    if (!this.graph || slot < 0 || slot >= (node.outputs?.length ?? 0)) return [];
    const ids: LinkId[] = [];
    for (const link of getLinksData(this.graph.links)) {
      if (
        String(link.origin_id) === String(node.id) &&
        Number(link.origin_slot) === slot &&
        this.graph.getLink?.(link.id)
      ) {
        ids.push(link.id);
      }
    }
    return ids;
  }

  /**
   * On a live LGraph, `input.link` and `output.links` are derived views of linkStore rather than
   * authoritative state, so "patching" them can never fix anything (and assigning to them either
   * no-ops or disconnects links). Instead only flag links that are dangling, out of slot bounds,
   * or duplicated; those are fixed by cleanly disconnecting that specific link.
   */
  override check(force: boolean = false): BadLinksData<LGraph> {
    if (this.checkedData && !force) {
      return {...this.checkedData};
    }
    const instructions: WorkflowLinkFixerInstruction[] = [];
    const seenIds = new Set<string>();
    const occupiedInputs = new Set<string>();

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
      const originOk =
        !!originNode &&
        Number.isInteger(link.origin_slot) &&
        link.origin_slot >= 0 &&
        link.origin_slot < (originNode.outputs?.length ?? 0);
      const targetOk =
        !!targetNode &&
        Number.isInteger(link.target_slot) &&
        link.target_slot >= 0 &&
        link.target_slot < (targetNode.inputs?.length ?? 0);
      if (!originOk || !targetOk) {
        instructions.push({
          op: "DELETE",
          linkId: link.id,
          reason:
            `Link #${link.id} references missing node or out-of-range slot ` +
            `(origin ${link.origin_id}:${link.origin_slot}, target ${link.target_id}:${link.target_slot})`,
        });
        continue;
      }

      const inputKey = `${targetNode!.id}:${link.target_slot}`;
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
    return {...this.checkedData};
  }

  deleteGraphLink(id: LinkId) {
    const link =
      (typeof (this.graph as any).getLink === "function"
        ? (this.graph as any).getLink(id)
        : null) ??
      (typeof (this.graph.links as any)?.get === "function"
        ? (this.graph.links as any).get(id)
        : (this.graph.links as any)?.[id]);
    if (!link) {
      return `Link #${id} not found in workflow links.`;
    }
    try {
      // `LLink.disconnect` unregisters this specific link from linkStore and the graph's link map,
      // without disconnecting whatever other link currently occupies its input slot.
      if (typeof (link as any).disconnect === "function") {
        (link as any).disconnect(this.graph);
      } else if (typeof (this.graph as any).removeLink === "function") {
        (this.graph as any).removeLink(id);
      } else if (typeof (this.graph.links as any)?.delete === "function") {
        (this.graph.links as any).delete(id);
      } else {
        delete (this.graph.links as any)[id];
      }
      return true;
    } catch (err: any) {
      return `Link #${id} failed to delete: ${err?.message || err}`;
    }
  }
}
