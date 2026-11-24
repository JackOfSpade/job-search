import { isJobModuleLinkNode } from './jobModuleLinks.js';

function hasNestedLink(node) {
  return (node?.data?.canvasData?.nodes || []).some(child => isJobModuleLinkNode(child) || hasNestedLink(child));
}

/** The nodes to copy without boxes for the other app, nested canvases included. */
export function withoutModuleLinks(nodes) {
  return nodes.filter(node => !isJobModuleLinkNode(node)).map((node) => {
    if (!hasNestedLink(node)) return node;
    const canvasData = node.data.canvasData;
    const kept = withoutModuleLinks(canvasData.nodes);
    const ids = new Set(kept.map(child => child.id));
    const edges = (canvasData.edges || []).filter(edge => ids.has(edge.source) && ids.has(edge.target));
    return { ...node, data: { ...node.data, canvasData: { ...canvasData, nodes: kept, edges } } };
  });
}

/** A toast saying what a copy could not carry, or null when it carried everything. */
export function copyLossNotice(originals, copies, oldIdToNewId = new Map()) {
  const copyById = new Map(copies.map(node => [node.id, node]));
  const parts = [];
  if (originals.some(node => isJobModuleLinkNode(node) || hasNestedLink(node))) {
    parts.push('A copy is a new module, so it is not connected to the other app.');
  }
  if (originals.some(node => node?.type === 'jobboard' && node.data?.hubState === 'done'
    && copyById.get(oldIdToNewId.get(node.id))?.data?.hubState === 'empty')) {
    parts.push('The copied Job Board has none of the job cards; the original still has them.');
  }
  if (parts.length === 0) return null;
  return {
    title: 'The copy is not complete',
    description: `${parts.join(' ')} To move modules with everything they hold, use Cut (⌘X) and Paste.`,
    type: 'info',
  };
}
