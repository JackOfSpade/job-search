import assert from 'node:assert';
import fs from 'node:fs';

import {
  permanentBoardDeletedKeys,
  rememberBoardDeletedKeysAtStart,
  rememberSharedDeletedKeysAtStart,
  forgetSharedDeletedKeys,
  resetBoardDeletionSessionForTests,
} from '../../shared/src/utils/boardDeletionSession.js';

const readSource = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');

// The text of the brace-balanced object literal that opens at `open` (the index of its `{`).
const objectAt = (source, open) => {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error('unbalanced object literal');
};

const callArguments = (source, callText) => {
  const out = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(callText, from);
    if (at < 0) return out;
    out.push(objectAt(source, at + callText.length - 1));
    from = at + callText.length;
  }
};

const withReset = (fn) => async () => {
  resetBoardDeletionSessionForTests();
  try {
    await fn();
  } finally {
    resetBoardDeletionSessionForTests();
  }
};

export default [
  {
    name: 'rememberBoardDeletedKeysAtStart: the first call for a board wins and later calls do nothing',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a', 'b']);
      rememberBoardDeletedKeysAtStart('b1', ['c', 'd']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a', 'b', 'c', 'd']), ['a', 'b']);
    }),
  },
  {
    name: 'rememberBoardDeletedKeysAtStart: the baseline is a copy of the keys it was given',
    run: withReset(async () => {
      const keys = ['a', 'b'];
      rememberBoardDeletedKeysAtStart('b1', keys);
      keys.push('c');
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a', 'b', 'c']), ['a', 'b']);
    }),
  },
  {
    name: 'rememberBoardDeletedKeysAtStart: boards keep separate baselines',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a']);
      rememberBoardDeletedKeysAtStart('b2', ['b']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a', 'b']), ['a']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b2', ['a', 'b']), ['b']);
    }),
  },
  {
    name: 'rememberBoardDeletedKeysAtStart: an empty first baseline still counts as the first call',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', []);
      rememberBoardDeletedKeysAtStart('b1', ['a']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a']), []);
    }),
  },
  {
    name: 'rememberBoardDeletedKeysAtStart ignores a non-string or empty board id',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('', ['a']);
      rememberBoardDeletedKeysAtStart(null, ['a']);
      rememberBoardDeletedKeysAtStart(7, ['a']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('', ['a']), []);
      assert.deepStrictEqual(permanentBoardDeletedKeys(null, ['a']), []);
      assert.deepStrictEqual(permanentBoardDeletedKeys(7, ['a']), []);
      assert.deepStrictEqual(permanentBoardDeletedKeys('7', ['a']), []);
    }),
  },
  {
    name: 'permanentBoardDeletedKeys returns the keys that are in the baseline, in the order given',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a', 'b', 'c']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['c', 'x', 'a']), ['c', 'a']);
    }),
  },
  {
    name: 'permanentBoardDeletedKeys withholds a key deleted this session',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['old']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['old', 'new-this-session']), ['old']);
    }),
  },
  {
    name: 'permanentBoardDeletedKeys returns [] for a board with no baseline',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('unknown', ['a']), []);
    }),
  },
  {
    name: 'permanentBoardDeletedKeys drops invalid entries and duplicates, and tolerates a non-array',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a', 'b', 5, null, '']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a', 'a', 5, null, '', undefined, 'b', 'a']), ['a', 'b']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', null), []);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', 'a'), []);
    }),
  },
  {
    name: 'resetBoardDeletionSessionForTests clears the baselines so a board can be remembered again',
    run: withReset(async () => {
      rememberBoardDeletedKeysAtStart('b1', ['a']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a']), ['a']);
      resetBoardDeletionSessionForTests();
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a']), []);
      rememberBoardDeletedKeysAtStart('b1', ['z']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['a', 'z']), ['z']);
    }),
  },
  {
    name: 'shared deletions present at start are permanent; later ones and brought-back ones are not sent',
    run: withReset(async () => {
      rememberSharedDeletedKeysAtStart('b1', ['s1', 's2']);
      rememberSharedDeletedKeysAtStart('b1', ['late']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', ['late']), ['s1', 's2']);
      forgetSharedDeletedKeys('b1', ['s1']);
      assert.deepStrictEqual(permanentBoardDeletedKeys('b1', []), ['s2']);
    }),
  },
  {
    name: 'JobBoardNode sends only permanentBoardDeletedKeys from both boardIntakeStep calls',
    run: async () => {
      const source = readSource('../../apps/job-board/src/nodes/JobBoardNode.jsx');
      const calls = callArguments(source, 'window.electronAPI.boardIntakeStep({');
      assert.strictEqual(calls.length, 2, 'there are exactly two boardIntakeStep calls');
      const deletedKeys = 'deletedKeys: permanentBoardDeletedKeys(id, Array.isArray(dismissedKeysRef.current) ? dismissedKeysRef.current : []),';
      const [retry, tick] = calls;
      assert(retry.includes("reevaluate: 'unscored'"), 'the first call is retryUnscored');
      assert(retry.includes(deletedKeys), 'retryUnscored filters deletedKeys');
      assert(tick.includes(deletedKeys), 'tick filters deletedKeys');
      assert(tick.includes('return permanentBoardDeletedKeys(id, (Array.isArray(deletedThroughCombineRef.current) ? deletedThroughCombineRef.current : []).filter(key => still.has(key)));'),
        'tick filters deletedSettledKeys');
      for (const call of calls) {
        assert(!/deletedKeys: Array\.isArray\(dismissedKeysRef/.test(call), 'no call sends the unfiltered list');
      }
    },
  },
  {
    name: 'JobBoardNode records the baseline once on mount in a useEffect',
    run: async () => {
      const source = readSource('../../apps/job-board/src/nodes/JobBoardNode.jsx');
      const call = 'useEffect(() => { rememberBoardDeletedKeysAtStart(id, dismissedKeysRef.current); }, [id]);';
      assert.strictEqual(source.split('rememberBoardDeletedKeysAtStart(').length - 1, 1, 'it is called exactly once');
      assert.strictEqual(source.split(call).length - 1, 1, 'the baseline is recorded by exactly one effect');
    },
  },
  {
    name: 'JobBoardNode recordBoardShownListings calls still pass the full dismissedJobKeys',
    run: async () => {
      const source = readSource('../../apps/job-board/src/nodes/JobBoardNode.jsx');
      const calls = callArguments(source, 'recordBoardShownListings?.({')
        .concat(callArguments(source, 'window.electronAPI.recordBoardShownListings({'));
      assert.strictEqual(calls.length, 4, 'there are exactly four recordBoardShownListings calls (the fourth retries a display receipt a crash left pending)');
      for (const call of calls) {
        assert(/, deletedKeys \}$/.test(call), 'the call passes the local deletedKeys list');
        assert(!call.includes('permanentBoardDeletedKeys'), 'the call is not filtered');
      }
      const full = /const deletedKeys = Array\.isArray\(getNode\(id\)\?\.data\?\.dismissedJobKeys\) \? getNode\(id\)\.data\.dismissedJobKeys : \[\];/g;
      assert.strictEqual((source.match(full) || []).length, 4, 'all four calls take the full dismissedJobKeys');
    },
  },
  {
    name: 'Canvas onBeforeDeleteGuarded takes a snapshot before it delegates to onBeforeDelete',
    run: async () => {
      const source = readSource('../../shared/src/Canvas.jsx');
      const start = source.indexOf('const onBeforeDeleteGuarded = useCallback(');
      assert(start >= 0, 'onBeforeDeleteGuarded is defined');
      const end = source.indexOf('const { onConnect', start);
      assert(end > start, 'the end of the callback is found');
      const body = source.slice(start, end);
      const snapshot = body.indexOf('    takeSnapshot();\n');
      const verdict = body.indexOf('return false;');
      const delegate = body.indexOf('return onBeforeDelete(request);');
      assert(snapshot > 0 && delegate > 0 && verdict > 0, 'all three statements are present');
      assert(verdict < snapshot, 'the snapshot comes after the coordinator verdict refusal');
      assert(snapshot < delegate, 'the snapshot comes before the delegation');
      assert(body.includes('}, [onBeforeDelete, getNodes, addToast, takeSnapshot]);'), 'takeSnapshot is a dependency');
    },
  },
];
