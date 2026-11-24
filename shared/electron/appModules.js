// The parts one app adds to the shared core. Each app's entry (apps/<app>/electron)
// adds its module before the shared main process starts, so shared code never
// imports an app's own files.
//
// A module may have:
//   jobHandlerGroups    functions that register job handlers on the shared ctx
//   jobHandlerDefaults  native implementations the shared registration injects
//   register()          registers its other handlers and starts its services
//   stop()              stops its services at quit
//   shutdown()          ends its running work at quit
const modules = [];

export function addAppModule(module) {
  if (!modules.includes(module)) modules.push(module);
}

export function appModules() {
  return [...modules];
}

export function appJobHandlerGroups() {
  return modules.flatMap(module => module.jobHandlerGroups || []);
}

export function appJobHandlerDefaults() {
  return Object.assign({}, ...modules.map(module => module.jobHandlerDefaults || {}));
}

/** Runs one quit step of every module; one module's failure never skips another's. */
export async function runAppModules(step) {
  await Promise.allSettled(modules.map(async module => module[step]?.()));
}
