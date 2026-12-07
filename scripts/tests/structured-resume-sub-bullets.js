// One-level sub-bullets in structured-resume.v1: a role bullet may carry an
// optional string `parentId` naming an EARLIER top-level bullet of the same
// role. This file holds the data rules, the renderer, the evidence-reuse
// exception and the disposition row to that design.
//
// Every fixture is invented (a pottery works and a print shop); nothing here
// is a real person, employer or career fact.
import { assert } from './testHelpers.js';
import {
  RESUME_CHECK_CLASSES,
  RESUME_CHECK_DISPOSITIONS,
  RESUME_CHECK_RATIONALES,
} from '../../shared/electron/ipc/resumeCheckDispositions.js';
import {
  STRUCTURED_RESUME_RULE_IDS,
  STRUCTURED_RESUME_SCHEMA_VERSION,
  renderStructuredApplicationResume,
  validateStructuredApplicationResume,
} from '../../shared/electron/ipc/structuredResume.js';

export default [
  {
    name: 'Résumé sub-bullets: parentId rules, nested rendering, reuse exception and disposition row',
    run() {

      const PARENT_RULE = 'bullet-parent-id-invalid';
      const REUSE_RULE = 'bullet-cites-evidence-already-spent-in-role';

      const ROLE1 = { id: 'role-kiln', title: 'Kiln Supervisor', company: 'Ashgrove Ceramics Works', dates: '2018 – 2023' };
      const ROLE2 = { id: 'role-press', title: 'Press Operator', company: 'Linden Print Shop', dates: '2014 – 2018' };
      const QUOTES = {
        ka: 'Scheduled glaze firings for twelve kilns each week.',
        kb: 'Cut kiln reload time by a third using a staggered shelf plan.',
        kc: 'Logged cone temperatures for every firing in a shared binder.',
        kd: 'Trained four new loaders on safe kiln door handling.',
        ke: 'Retired the paper firing slips in favour of a wall chart.',
        pa: 'Ran the weekend poster press for local theatre bills.',
      };
      const careerData = [
        'Ilsa Verrin', 'ilsa.verrin@example.test', '',
        `## ${ROLE1.company}`, ROLE1.title, `*${ROLE1.dates}*`, '',
        ...['ka', 'kb', 'kc', 'kd', 'ke'].map(key => `- ${QUOTES[key]}`), '', '---', '',
        `## ${ROLE2.company}`, ROLE2.title, `*${ROLE2.dates}*`, '',
        `- ${QUOTES.pa}`,
      ].join('\n');
      const catalog = Object.entries(QUOTES).map(([id, quote]) => ({ id, sourceId: 'career-data', quote }));
      const context = {
        sourceRoles: [ROLE1, ROLE2].map(role => ({ ...role, location: '' })),
        evidenceCatalog: catalog,
        careerData,
      };

      const bullet = (id, key, parentId) => ({
        id, text: QUOTES[key], evidenceIds: [key], ...(parentId === undefined ? {} : { parentId }),
      });
      const draftOf = bullets => ({
        schemaVersion: STRUCTURED_RESUME_SCHEMA_VERSION,
        identity: { name: 'Ilsa Verrin', contact: ['ilsa.verrin@example.test'] },
        roles: [
          { ...ROLE1, location: '', bullets },
          { ...ROLE2, location: '', bullets: [bullet('press-1', 'pa')] },
        ],
      });

      function outcomeOf(draft) {
        try {
          const validated = validateStructuredApplicationResume(draft, context);
          return { thrown: false, rules: [], advisoryIds: validated.advisories.map(entry => entry.id), validated };
        } catch (error) {
          if (error?.code !== 'STRUCTURED_RESUME_INVALID') throw error;
          return { thrown: true, rules: error.rules, advisoryIds: error.advisories.map(entry => entry.id), error };
        }
      }
      const li = text => `<li>${text}</li>`;

      // ---- parentId kept and rendered nested --------------------------------------
      const nested = draftOf([bullet('p', 'ka'), bullet('c1', 'kb', 'p'), bullet('c2', 'kc', 'p'), bullet('t', 'kd')]);
      const nestedOutcome = outcomeOf(nested);
      assert(!nestedOutcome.thrown, `a valid parent with two children validates, got ${nestedOutcome.rules}`);
      assert(!nestedOutcome.rules.includes(PARENT_RULE), 'a valid parent link is not an offense');
      const nestedHtml = renderStructuredApplicationResume(nested, context);
      const nestedList = `<ul class="highlights">${li(`${QUOTES.ka}<ul>${li(QUOTES.kb)}${li(QUOTES.kc)}</ul>`)}${li(QUOTES.kd)}</ul>`;
      assert(nestedHtml.includes(nestedList), 'a parent with children renders <li>parent<ul><li>child</li>...</ul></li> inside ul.highlights, then the top-level bullet');
      assert(!nestedHtml.includes('<ul class='.concat('"highlights"><li>', QUOTES.kb)) && !nestedHtml.includes(`${li(QUOTES.kb)}${li(QUOTES.kc)}${li(QUOTES.kd)}`), 'children are not emitted as top-level items');
      assert((nestedHtml.match(/<ul/g) || []).length === 3, 'one highlights list per role plus exactly one inner list');
      assert(JSON.stringify(nestedOutcome.validated).includes('"parentId":"p"'), 'normalizeRole keeps a valid string parentId');

      // ---- no parentId: unchanged ---------------------------------------------------
      const flat = draftOf([bullet('p', 'ka'), bullet('t', 'kb')]);
      const flatOutcome = outcomeOf(flat);
      assert(!flatOutcome.thrown, 'a résumé without parentId still validates');
      assert(!JSON.stringify(flatOutcome.validated).includes('parentId'), 'the parentId key is omitted when absent');
      const flatHtml = renderStructuredApplicationResume(flat, context);
      assert(flatHtml.includes(`<ul class="highlights">${li(QUOTES.ka)}${li(QUOTES.kb)}</ul>`), 'flat bullets render as plain <li> items exactly as before');
      assert((flatHtml.match(/<ul/g) || []).length === 2, 'no inner list appears without parentId');

      // ---- invalid links --------------------------------------------------------------
      const INVALID = {
        'unknown parent id': [bullet('p', 'ka'), bullet('c', 'kb', 'nope')],
        'parent that comes later': [bullet('c', 'kb', 'p'), bullet('p', 'ka')],
        'self reference': [bullet('p', 'ka'), bullet('c', 'kb', 'c')],
        'parent that is itself a child': [bullet('p', 'ka'), bullet('c', 'kb', 'p'), bullet('g', 'kc', 'c')],
        'non-contiguous child': [bullet('p', 'ka'), bullet('t', 'kb'), bullet('c', 'kc', 'p')],
        'more than three children': [bullet('p', 'ka'), bullet('c1', 'kb', 'p'), bullet('c2', 'kc', 'p'), bullet('c3', 'kd', 'p'), bullet('c4', 'ke', 'p')],
        'non-string parentId': [bullet('p', 'ka'), bullet('c', 'kb', 7)],
        'empty parentId': [bullet('p', 'ka'), bullet('c', 'kb', '')],
      };
      for (const [label, bullets] of Object.entries(INVALID)) {
        const outcome = outcomeOf(draftOf(bullets));
        assert(outcome.thrown && outcome.rules.includes(PARENT_RULE), `${label} is reported as ${PARENT_RULE}, got ${JSON.stringify(outcome.rules)}`);
      }
      const threeChildren = outcomeOf(draftOf([bullet('p', 'ka'), bullet('c1', 'kb', 'p'), bullet('c2', 'kc', 'p'), bullet('c3', 'kd', 'p')]));
      assert(!threeChildren.thrown, 'exactly three children is allowed');
      const secondGroup = outcomeOf(draftOf([bullet('p', 'ka'), bullet('c1', 'kb', 'p'), bullet('q', 'kc'), bullet('d1', 'kd', 'q')]));
      assert(!secondGroup.thrown, 'a top-level bullet ends one group and may start another');

      // ---- evidence-reuse exception ---------------------------------------------------
      const ownParent = outcomeOf(draftOf([bullet('p', 'ka'), { id: 'c', text: 'Stacked the shelves in a fixed order.', evidenceIds: ['ka'], parentId: 'p' }]));
      assert(!ownParent.thrown && !ownParent.advisoryIds.includes(REUSE_RULE), 'a child citing only its own parent’s ids is not a fragmentation offense');
      const noParent = outcomeOf(draftOf([bullet('p', 'ka'), { id: 'c', text: 'Stacked the shelves in a fixed order.', evidenceIds: ['ka'] }]));
      assert(noParent.advisoryIds.includes(REUSE_RULE), 'the same bullet without parentId is still flagged');
      const otherEarlier = outcomeOf(draftOf([bullet('x', 'kb'), bullet('p', 'ka'), { id: 'c', text: 'Stacked the shelves in a fixed order.', evidenceIds: ['kb'], parentId: 'p' }]));
      assert(otherEarlier.advisoryIds.includes(REUSE_RULE), 'a child duplicating a different earlier bullet is still flagged');
      const topDuplicate = outcomeOf(draftOf([bullet('x', 'kb'), { id: 'y', text: 'Stacked the shelves in a fixed order.', evidenceIds: ['kb'] }]));
      assert(topDuplicate.advisoryIds.includes(REUSE_RULE), 'a top-level bullet duplicating an earlier one is still flagged');

      // ---- disposition row --------------------------------------------------------------
      assert(RESUME_CHECK_DISPOSITIONS[PARENT_RULE] === 'gate', 'the parent-link rule is a gate');
      assert(RESUME_CHECK_CLASSES[PARENT_RULE] === 'HYGIENE', 'the parent-link rule is HYGIENE');
      assert(/orphaned/.test(RESUME_CHECK_RATIONALES[PARENT_RULE] || ''), 'the parent-link rule states why');
      assert(STRUCTURED_RESUME_RULE_IDS.includes(PARENT_RULE), 'the validator lists the rule id');
    },
  },
];
