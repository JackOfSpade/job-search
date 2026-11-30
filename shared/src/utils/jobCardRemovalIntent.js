// Replacing a Board's rendered children is not a user dismissal. Keep that
// intent scoped to exact card IDs until React Flow's asynchronous deletion
// lifecycle settles; never persist it on the cards or infer it from logging.
const displayRemovals = new Map();
// Group IDs live in their own registry: isJobCardDisplayRemoval must stay
// job-card-only, while the delete cascade needs to know which groups are being
// replaced so it does not drag the preserved cards below them into the deletion.
const treeDisplayRemovals = new Map();

function addOwner(registry, id, token) {
  const owners = registry.get(id) || new Set();
  owners.add(token);
  registry.set(id, owners);
}

function removeOwner(registry, id, token) {
  const owners = registry.get(id);
  owners?.delete(token);
  if (!owners?.size) registry.delete(id);
}

function idsOfType(nodes, type) {
  return [...new Set((Array.isArray(nodes) ? nodes : [])
    .filter(node => node?.type === type && typeof node.id === 'string')
    .map(node => node.id))];
}

export function beginJobCardDisplayRemoval(nodes) {
  const token = Symbol('job-card-display-removal');
  const ids = idsOfType(nodes, 'jobcard');
  const groupIds = idsOfType(nodes, 'jobgroup');
  for (const id of ids) addOwner(displayRemovals, id, token);
  for (const id of groupIds) addOwner(treeDisplayRemovals, id, token);
  return () => {
    for (const id of ids) removeOwner(displayRemovals, id, token);
    for (const id of groupIds) removeOwner(treeDisplayRemovals, id, token);
  };
}

export function isJobCardDisplayRemoval(nodeId) {
  return (displayRemovals.get(nodeId)?.size || 0) > 0;
}

export function isJobTreeDisplayRemoval(nodeId) {
  return (treeDisplayRemovals.get(nodeId)?.size || 0) > 0;
}
