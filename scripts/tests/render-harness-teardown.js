import assert from 'node:assert/strict';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';

export default [
  {
    name: 'withDom lets React work queued outside act() finish before it removes the DOM globals',
    async run() {
      const bundle = await bundleComponent('scripts/tests/fixtures/practice-connector/QueuedRenderProbe.jsx');
      try {
        let container;
        await withDom(async window => {
          const { React, createRoot, QueuedRenderProbe } = bundle.module;
          // No act(): the render waits in the bundle's Scheduler queue, as an
          // update from a timer or a late promise would. Before the fix it ran
          // after window was deleted and killed the whole test process.
          globalThis.IS_REACT_ACT_ENVIRONMENT = false;
          container = window.document.getElementById('root');
          createRoot(container).render(React.createElement(QueuedRenderProbe, { label: 'queued render' }));
          assert.equal(container.innerHTML, '', 'the render is still queued when the test body returns');
        });
        assert.equal(typeof globalThis.window, 'undefined');
        assert.equal(container.innerHTML, '<p>queued render</p>', 'the queued render ran while window still existed');
        await new Promise(resolve => setTimeout(resolve, 20));
      } finally {
        await bundle.dispose();
      }
    },
  },
];
