import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseResultRows, codeTaskIds, APPLICATION_STAGES, filesFor } from './ai-retest-triage.mjs';

const DOC = `# t
## Results by call
| Call | Current | Status | Baseline | Evidence |
|---|---|---|---|---|
| \`career-profile-audit-completeness\`, \`-grounding\` | Haiku medium | Re-proven | 91e853be (2026-11-28); stored prompts | x |
| \`job-query-generation\` | Haiku medium | needs test | none (untested) | |
| \`fact-check\`, \`fact-correction\` | Opus high | Re-proven | fact-check: e915b78f (2026-11-21); fact-correction: 0ca222b9 (2026-11-21) | x |
## Log
| \`not-a-row\` | x | x | deadbeef | |
`;

test('parseResultRows reads baselines, suffix ids, per-id baselines and untested rows', () => {
  const rows = parseResultRows(DOC);
  assert.equal(rows.get('career-profile-audit-completeness').baseline, '91e853be');
  assert.equal(rows.get('career-profile-audit-grounding').baseline, '91e853be');
  assert.equal(rows.get('job-query-generation').untested, true);
  assert.equal(rows.get('fact-check').baseline, 'e915b78f');
  assert.equal(rows.get('fact-correction').baseline, '0ca222b9');
  assert.equal(rows.has('not-a-row'), false, 'only the Results section is read');
});

test('every code task id and application stage has a row in the real doc', () => {
  const rows = parseResultRows(fs.readFileSync(new URL('../docs/ai-model-selection.md', import.meta.url), 'utf8'));
  const ids = [...codeTaskIds(), ...APPLICATION_STAGES];
  assert.ok(ids.length > 40);
  assert.deepEqual(ids.filter(id => !rows.has(id)), []);
});

test('filesFor maps application stages and career tasks to their prompt files', () => {
  assert.ok(filesFor('write').some(file => file.endsWith('applicationWriteVerify.js')));
  assert.ok(filesFor('career-profile-clean').some(file => file.endsWith('careerCleanLayer.js')));
  assert.ok(filesFor('career-profile-repair').some(file => file.endsWith('careerSnapshot.js')));
});
