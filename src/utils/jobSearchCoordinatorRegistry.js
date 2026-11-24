function unavailable(kind, nodeId) {
  const label = kind === 'board' ? 'Job Board Module' : 'Job Search Module';
  const error = new Error(`${label} ${nodeId || '(unknown)'} is not available`);
  error.code = kind === 'board'
    ? 'JOB_BOARD_MODULE_UNAVAILABLE'
    : 'JOB_SEARCH_MODULE_UNAVAILABLE';
  error.nodeId = nodeId || null;
  return error;
}

function deferIdentityRemoval(registrations, nodeId, registration) {
  Promise.resolve().then(() => Promise.resolve().then(() => {
    if (registrations.get(nodeId) === registration) registrations.delete(nodeId);
  }));
}

/**
 * Stateful, renderer-independent registry of the mounted Job Search and Job
 * Board cards, so quitting the app can pause each one and deleting a Board can
 * cancel the build it is running. No card starts or stops another through it.
 */
export function createJobSearchCoordinatorRegistry() {
  const searchRegistrations = new Map();
  const boardRegistrations = new Map();

  const register = (registrations, nodeId, registration) => {
    registrations.set(nodeId, registration);
    return () => {
      // A Board stays cancellable during unmount, so a deletion cleanup can
      // still settle its build; a replacement wins through the identity check.
      registration.closing = true;
      deferIdentityRemoval(registrations, nodeId, registration);
    };
  };

  const registerSearchModule = (nodeId, pauser) => {
    if (typeof nodeId !== 'string' || !nodeId.trim() || typeof pauser !== 'function') {
      throw new Error('registerSearchModule requires a node id and pause handler');
    }
    return register(searchRegistrations, nodeId, { pauser, closing: false });
  };

  const registerBoardModule = (nodeId, canceller, pauser = null) => {
    if (typeof nodeId !== 'string' || !nodeId.trim() || typeof canceller !== 'function') {
      throw new Error('registerBoardModule requires a node id and cancellation handler');
    }
    return register(boardRegistrations, nodeId, { canceller, pauser, closing: false });
  };

  const cancelBoardModule = (nodeId, options = {}) => {
    const registration = boardRegistrations.get(nodeId);
    if (!registration) return Promise.reject(unavailable('board', nodeId));
    try {
      return Promise.resolve(registration.canceller(options));
    } catch (error) {
      return Promise.reject(error);
    }
  };

  // Pause is deliberately distinct from cancellation: cancellation rolls back
  // Board inputs and retires accepted AI steps. Quit must retain both.
  const pauseModule = (kind, registrations, nodeId, options) => {
    const registration = registrations.get(nodeId);
    if (!registration || registration.closing || typeof registration.pauser !== 'function') {
      return Promise.reject(unavailable(kind, nodeId));
    }
    try { return Promise.resolve(registration.pauser(options)); }
    catch (error) { return Promise.reject(error); }
  };
  const pauseSearchModule = (nodeId, options = {}) => pauseModule('search', searchRegistrations, nodeId, options);
  const pauseBoardModule = (nodeId, options = {}) => pauseModule('board', boardRegistrations, nodeId, options);

  return {
    registerSearchModule,
    registerBoardModule,
    cancelBoardModule,
    pauseSearchModule,
    pauseBoardModule,
  };
}
