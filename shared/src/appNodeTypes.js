// The canvas modules one app adds to the shared canvas. Each app's window entry
// adds its own before the canvas loads, so shared code never imports an app's files.
const added = {};

export function addAppNodeTypes(nodeTypes) {
  Object.assign(added, nodeTypes);
}

export function appNodeTypes() {
  return { ...added };
}

let load = async () => {};

/** Set by the app's entry; keeps its module code out of the first paint. */
export function setAppNodeTypesLoader(loader) {
  load = loader;
}

export function loadAppNodeTypes() {
  return load();
}
