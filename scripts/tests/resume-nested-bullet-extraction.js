// One level of nested bullets in a rendered résumé's `ul.highlights`:
// extractResumeEvidence walks the list as a DOM, checkResumeBulletSelfContainment
// skips sub-bullets, and neutralizeHighlightTextEmphasis reaches every depth.
// All fixture text is invented.
import assert from 'node:assert/strict';
import {
  checkResumeBulletSelfContainment,
  extractResumeEvidence,
} from '../../apps/job-board/electron/ipc/jobApplication.js';
import { neutralizeHighlightTextEmphasis } from '../../apps/job-board/electron/ipc/resumeHtml.js';

export default [
  {
    name: 'Rendered résumé readers handle one level of nested bullets',
    run() {

      const page = highlights => `<main class="page"><section class="section"><article class="role">`
        + `<span class="title">Widget Engineer</span><span class="company">Example Works</span>`
        + `<ul class="highlights">${highlights}</ul></article></section></main>`;

      // 1. Flat markup: same bullets as before, plus depth 0.
      {
        const flat = page(
          '<li>Cut report time by 40%.</li>'
          + '<li>Shipped <span data-achievement-id="ach-1">3 releases</span> a quarter.</li>'
          + '<li>Chose a queue <span class="tradeoff"><span class="annotation-label">Trade-off</span> accepted slower writes</span>.</li>',
        );
        const evidence = extractResumeEvidence(flat);
        assert.deepStrictEqual(evidence.roles[0].bullets, [
          { text: 'Cut report time by 40%.', tradeoff: '', budgetText: 'Cut report time by 40%.', achievementIds: [], depth: 0 },
          { text: 'Shipped 3 releases a quarter.', tradeoff: '', budgetText: 'Shipped 3 releases a quarter.', achievementIds: ['ach-1'], depth: 0 },
          {
            text: 'Chose a queue Trade-off accepted slower writes .',
            tradeoff: 'accepted slower writes',
            budgetText: 'Chose a queue Trade-off accepted slower writes.',
            achievementIds: [],
            depth: 0,
          },
        ]);
        assert.equal(evidence.bulletTexts.length, 3);
        assert.deepStrictEqual(evidence.bulletTexts, evidence.roles[0].bullets.map(bullet => bullet.text));
        assert.deepStrictEqual(evidence.achievementIds, ['ach-1']);
      }

      // 2. Nested markup.
      const nested = page(
        '<li>Parent text<ul><li>Child one</li><li>Child two</li></ul></li>'
        + '<li>Next top-level</li>'
        + '<li>Second parent<ol><li>Only child</li></ol></li>'
        + '<li>Last top-level</li>',
      );
      {
        const evidence = extractResumeEvidence(nested);
        const bullets = evidence.roles[0].bullets;
        assert.deepStrictEqual(bullets.map(bullet => bullet.text), [
          'Parent text', 'Child one', 'Child two', 'Next top-level', 'Second parent', 'Only child', 'Last top-level',
        ]);
        assert.deepStrictEqual(bullets.map(bullet => bullet.depth), [0, 1, 1, 0, 0, 1, 0]);
        assert.equal(bullets[0].parentIndex, undefined);
        assert.equal(bullets[1].parentIndex, 0);
        assert.equal(bullets[2].parentIndex, 0);
        assert.equal(bullets[3].parentIndex, undefined);
        assert.equal(bullets[5].parentIndex, 4);
        assert.equal(bullets[0].budgetText, 'Parent text');
        assert.ok(!bullets.some(bullet => /Parent textChild/.test(bullet.text)), 'parent and child text must not be glued');
        assert.deepStrictEqual(evidence.bulletTexts, bullets.map(bullet => bullet.text));
      }

      // 3. Self-containment: a child is skipped, the same text at top level is flagged.
      {
        const childOnly = page('<li>Built the ledger service for the finance team<ul><li>Integrated that application with the billing queue.</li></ul></li>');
        const result = checkResumeBulletSelfContainment(childOnly);
        assert.equal(result.passed, true, result.detail);

        const topLevel = page('<li>Built the ledger service for the finance team</li><li>Integrated that application with the billing queue.</li>');
        const flagged = checkResumeBulletSelfContainment(topLevel);
        assert.equal(flagged.passed, false);
        assert.match(flagged.detail, /Example Works bullet 2 uses “that application”/);
      }

      // 4. Emphasis neutralisation at every depth.
      {
        const html = '<p><strong>outside</strong></p><ul class="highlights">'
          + '<li>Parent<ul><li>Child <strong class="k" data-achievement-id="ach-9">metric</strong> here</li></ul></li>'
          + '<li>Later <b>tool</b> bullet</li></ul><p><b>after</b></p>';
        assert.equal(
          neutralizeHighlightTextEmphasis(html),
          '<p><strong>outside</strong></p><ul class="highlights">'
            + '<li>Parent<ul><li>Child <span class="k" data-achievement-id="ach-9">metric</span> here</li></ul></li>'
            + '<li>Later <span>tool</span> bullet</li></ul><p><b>after</b></p>',
        );

        const flatPlain = '<ul class="highlights"><li>One</li><li>Two<ul><li>Three</li></ul></li><li>Four</li></ul><p><b>kept</b></p>';
        assert.equal(neutralizeHighlightTextEmphasis(flatPlain), flatPlain);
        const flatNoEmphasis = '<ul class="highlights"><li>One</li><li>Two</li></ul>';
        assert.equal(neutralizeHighlightTextEmphasis(flatNoEmphasis), flatNoEmphasis);
      }
    },
  },
];
