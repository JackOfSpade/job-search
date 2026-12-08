import strict from 'node:assert/strict';
import { assertSourceQuoteLinksFinalText, __pasteUnitGroundingErrorsForTests, postingFreeClauses, __reportsNoPastWorkForTests } from '../../apps/job-board/electron/ipc/localAiApplication.js';

// 2026-11-15: replaying the recorded cover-letter rejections of 24 jobs showed
// that the writer's brief asks every body paragraph to say which of the job's
// needs it meets, and that the grounding gate then read the posting's own words
// in that statement as claims about the candidate. These cases pin what is the
// posting's to state and what stays the candidate's to prove.
const COMPANY = 'Northwind Labs';
const WORK = 'dispatch rosters for freight routes';
const QUOTE = `I built and rebuilt ${WORK}. I now run ${WORK}. My work on ${WORK} cut triage time. I maintained ${WORK} and coordinated updates with the team during regular operations.`;
const POSTING = `${COMPANY} needs reliable dispatch rosters for freight routes. The Routing team runs Kafka pipelines and will improve existing rosters. Freight Systems Engineer II.`;

function verdicts(text, { posting = POSTING, quote = QUOTE } = {}) {
  const options = { identityTokens: [], targetTitle: 'Freight Systems Engineer II', targetCompany: COMPANY, postingText: posting };
  let assembly = [];
  try { assertSourceQuoteLinksFinalText(text, [quote], 'coverLetterParagraphs', 0, options); }
  catch (error) { assembly = error.validationFailures || [error.message]; }
  const drafting = __pasteUnitGroundingErrorsForTests({ unitLabel: 'Cover-letter paragraph', unitId: 'p1',
    finalText: text, evidenceIds: ['career-one'], acceptedEvidence: [{ id: 'career-one', sourceId: 'career-data', quote }],
    label: 'coverLetterParagraphs', ...options });
  return { assembly, drafting };
}

function accepts(text, extra) {
  const { assembly, drafting } = verdicts(text, extra);
  strict.deepEqual(assembly, [], `assembly should accept: ${text}`);
  strict.deepEqual(drafting, [], `drafting should accept: ${text}`);
}

function rejects(text, pattern, extra) {
  const { assembly, drafting } = verdicts(text, extra);
  strict.ok(assembly.some(message => pattern.test(message)), `assembly should reject (${pattern}): ${text} -> ${JSON.stringify(assembly)}`);
  strict.ok(drafting.some(message => pattern.test(message)), `drafting should reject (${pattern}): ${text} -> ${JSON.stringify(drafting)}`);
}

export default [
  {
    name: 'posting-facing clauses: a sentence that only reads the posting back may use the names the posting states',
    run() {
      accepts(`As I read the Freight Systems Engineer II posting, the Routing team mostly needs reliable ${WORK}. I built ${WORK}.`);
      // The reading frame frees nothing once the sentence also speaks as the candidate.
      rejects(`As I read the posting, the Routing team needs the Kafka pipelines I built. I built ${WORK}.`, /Kafka/u);
    },
  },
  {
    name: 'posting-facing clauses: a relative tail addressed to the reader is graded against the posting, not the career quotes',
    run() {
      accepts(`I built ${WORK}, which meets your need for an engineer who runs Kafka pipelines.`);
      accepts(`I built ${WORK}, which answers your call to improve existing rosters.`);
      const split = postingFreeClauses(`I built ${WORK}, which meets your need for an engineer who runs Kafka pipelines.`, COMPANY);
      strict.deepEqual(split.free, [false, true], 'only the tail is the posting’s');
      // A name the posting does not state is still the candidate's to prove.
      rejects(`I built ${WORK}, which meets your need for an engineer who runs Hadoop pipelines.`, /Hadoop/u);
      // The same name written in the candidate's own clause is a claim about the candidate.
      rejects(`I built Kafka ${WORK}, which meets your need for Kafka pipelines.`, /Kafka/u);
      // A qualifier the posting does not state is not the posting's to lend.
      rejects(`I built ${WORK}, which answers your call to accelerate existing rosters.`, /accelerat/u);
      // A tail that reports a result of the candidate's work stays with that work.
      rejects(`I built ${WORK}, which improved your Kafka pipelines.`, /Kafka|improve/u);
      // A tail with a past verb reports more of the candidate's work.
      rejects(`I built ${WORK}, which fed your Kafka pipelines.`, /Kafka/u);
      // So does a clause that drops its subject, or one that carries the candidate's predicate on.
      rejects(`Built ${WORK} in Kafka for your team.`, /Kafka/u);
      rejects(`I built ${WORK} and feed the rotation in Kafka, the way your team works.`, /Kafka/u);
      // Naming the employer does not make a tail the reader's (pinned on 2026-11-08).
      rejects(`I built ${WORK}, which meets ${COMPANY}'s need for dispatch rosters.`, /Northwind/u);
    },
  },
  {
    name: 'posting-facing clauses: a denial of experience is not a claim of it, and a boast in the negative still is',
    run() {
      accepts(`I maintained ${WORK}, but I have not yet built Kafka pipelines.`);
      accepts(`I maintained ${WORK}. I have not yet worked on Kafka pipelines.`);
      const denial = postingFreeClauses(`I maintained ${WORK}, but I have not yet built Kafka pipelines.`, COMPANY);
      strict.deepEqual(denial.denial, [false, true], 'the denial is its own clause');
      // What the candidate lacks still has to be something the posting names.
      rejects(`I maintained ${WORK}, but I have not yet built Hadoop pipelines.`, /Hadoop/u);
      // "never" and a verb of failing are boasts about the work, not denials of it.
      strict.equal(postingFreeClauses('I have never missed a Kafka release.', COMPANY).denial[0], false);
      strict.equal(postingFreeClauses('I have not missed a Kafka release.', COMPANY).denial[0], false);
      rejects(`I maintained ${WORK}. I have never missed a Kafka release.`, /Kafka|unrelated/u);
    },
  },
  {
    name: 'closing lesson: what the work taught the candidate owes the quotes no shared term, and still proves every name, count and ownership word',
    run() {
      accepts('This experience taught me that software only counts once people can rely on it. I would bring that habit to your team.');
      accepts(`I maintained ${WORK}. I also learned that a system is only finished when the people depending on it can keep going.`);
      // Only the shared-term floor is waived.
      rejects('This experience taught me to run Hadoop clusters for people who rely on them.', /Hadoop/u);
      rejects('This experience taught me that 40 engineers can rely on one system.', /40/u);
      rejects('This experience taught me that I led every release people could rely on.', /led|leadership/iu);
      // A sentence that is not a lesson still has to restate the cited work.
      rejects(`I maintained ${WORK}. I enjoyed mentoring volunteers through quiet valleys.`, /unrelated/u);
    },
  },
  {
    name: 'posting-facing clauses: a trailing statement of intent owes the career quotes no shared term',
    run() {
      accepts(`I maintained ${WORK}, and I would like to learn the rest from your team.`);
      // An intent clause that brings a possession of the candidate's is a claim again.
      rejects(`I maintained ${WORK}, and I would bring my Hadoop certification to your team.`, /Hadoop|certif/u);
    },
  },
  {
    // 2026-12-08: an intent sentence that restates a posting participle ("each approved plan", "to shipped
    // rosters", "keeping changes tested and documented") stays graded as a claim on purpose. Four adversarial
    // rounds showed that blanking such participles hid invented figures and names inside the blanked phrase,
    // so the sentence is read as at HEAD: a past verb of the candidate's own, or an unstated figure or name, fails.
    name: 'posting-facing clauses: an intent sentence stays graded as a claim, whatever participles it restates',
    run() {
      const posting = `${POSTING} The developer takes each approved delivery plan, ships tested rosters, and keeps changes tested and documented before release.`;
      rejects(`I maintained ${WORK}. In this job I would take each plan I approved and keep it running.`, /unrelated|approved|decision/u, { posting });
      rejects(`I maintained ${WORK}. I approved each plan for the team.`, /approved|decision|unrelated/u, { posting });
      rejects(`I maintained ${WORK}. In this job I would take each approved plan, and I approved the last one myself.`, /approved|decision|unrelated/u, { posting });
      rejects(`I maintained ${WORK}. In this job I would bring my approved plans to the team.`, /approved|decision|unrelated/u, { posting });
      rejects(`I maintained ${WORK}. In this job I would keep each plan and I approved budgets.`, /approved|decision|unrelated/u, { posting });
      rejects(`I maintained ${WORK}. In this job the work taught me to take each plan I approved.`, /approved|decision|unrelated/u, { posting });
      rejects(`I maintained ${WORK}. In this role I would apply a managed budget of $2 million to the plan.`, /managed|\$|million|unsupported|unrelated|figure/u, { posting });
      rejects(`I maintained ${WORK}. In this job I would move from a managed team of twelve to a larger one.`, /managed|twelve|unsupported|unrelated|figure|count/u, { posting });
    },
  },
  {
    // A reading of the role that restates the posting with no past-tense or qualifier word is accepted by the
    // existing stance-hedge reading; these pin that, and that a claim inside a reading stays graded.
    name: 'posting-facing clauses: "I read the main need of this role as ..." and "..., as I read it, is ..." read the posting back',
    run() {
      const posting = `${POSTING} The developer takes a delivery plan for ${WORK} and ships it.`;
      accepts(`I read the main need of this role as a developer who can take a delivery plan for ${WORK} and ship it. I maintained ${WORK}.`, { posting });
      accepts(`The role's main need, as I read it, is a developer who takes a delivery plan for ${WORK} and ships it. I maintained ${WORK}.`, { posting });
      // Another first-person word, or a word the posting does not state, makes it a claim again.
      rejects(`As I read it, this role needs the approved plans for ${WORK} that I wrote. I maintained ${WORK}.`, /approved|decision|Kafka|unrelated/u, { posting });
      rejects(`The role's main need, as I read it, is a developer who has accelerated ${WORK}. I maintained ${WORK}.`, /accelerat/u, { posting });
    },
  },
  {
    // "... this role asks for once a plan is approved", "... the workflow this position is built around":
    // a present passive whose subject is the target states what the target is made of.
    name: 'posting-facing clauses: a present passive in a clause that only addresses the target is not work done',
    run() {
      const posting = `${POSTING} The developer takes an approved delivery plan and ships a working feature.`;
      accepts(`I built ${WORK}, which is the delivery this role asks for once a plan is approved.`, { posting });
      const bare = 'I maintained dispatch rosters for freight routes and coordinated updates with the team.';
      accepts(`I maintained ${WORK}, the everyday workflow this position is built around.`, { quote: bare });
      // A past passive, or a past verb in the clause, is still work, and an unstated authorship word still fails.
      rejects(`I built ${WORK}, which was approved by your team.`, /approved|shares no meaningful term/u, { posting });
      rejects(`I built ${WORK}, which is the delivery this role improved.`, /improve|shares no meaningful term/u, { posting });
      rejects(`I maintained ${WORK}, the pipelines I built to run this position's workflow.`, /built|authorship/u, { quote: bare });
    },
  },
  {
    // 2026-12-08: lowering this to one shared term (for openers that paraphrase the paragraph) was tried and
    // reverted: an adversarial check showed a head could then claim unstated mentoring, negotiation or awards
    // on one shared noun. A sentence with a clause addressed to the target still owes the quotes two terms.
    name: 'posting-facing clauses: a clause addressed to the target does not lower the shared-term minimum',
    run() {
      const bare = `I maintained ${WORK} and coordinated updates with the team.`;
      for (const head of ['I mentored junior engineers on dispatch', 'I negotiated dispatch vendor contracts',
        'I was promoted for my dispatch work', 'I have worked on rosters from the backend through the interface']) {
        rejects(`${head}, which is the core of this role. I maintained ${WORK}.`, /unrelated/u, { quote: bare });
      }
      rejects(`I have worked on rosters from the backend through the interface. I maintained ${WORK}.`, /unrelated/u);
      // Terms the quotes share only with the target tail do not ground the head.
      rejects(`I coached junior engineers, which is the core of this role's dispatch rosters for freight routes. I maintained ${WORK}.`, /unrelated/u, { quote: bare });
    },
  },
  {
    // "web applications ... and their deployment" for a quote's "a web app ... deployed on any server".
    name: 'posting-facing clauses: application is one family with app, and a -ment noun with its verb, for authorship overlap',
    run() {
      const quote = 'I built a web app for freight dispatchers, containerized so it can be deployed on any server configuration.';
      accepts(`I built web applications for freight dispatchers and handled their deployment, which is the core of this role. I maintained ${WORK}.`, { quote: `${quote} I maintained ${WORK}.` });
      // Different work is still different: nothing about a payment system is stated.
      rejects(`I built payment applications and handled their settlement, which is the core of this role.`, /built|authorship|unrelated/u, { quote });
    },
  },
  {
    // Review 2026-12-08: an intent sentence with a past-work claim appended must still be read as a claim.
    name: 'posting-facing clauses: an intent sentence does not hide a past-work claim ("having led", "I also led", "I\'d built")',
    run() {
      const posting = `${POSTING} Terraform and Kubernetes are used. The developer takes an approved delivery plan.`;
      const rx = /owned|led|approved|founded|managed|unrelated|decision|leadership|built/u;
      rejects('In this job I would ship approved plans, having owned the Terraform migration.', rx, { posting });
      rejects('In this job I would ship approved plans, having led the web applications team.', rx, { posting });
      rejects('I would ship approved plans, having approved every release before.', rx, { posting });
      rejects('In this job I would build web applications, and I even founded the team.', rx, { posting });
      rejects('In this job I would ship approved plans, and I also managed the web applications team.', rx, { posting });
      rejects('In this job I would help, and I\'d built the pipelines before.', rx, { posting });
      strict.strictEqual(__reportsNoPastWorkForTests('I would help with the pipelines I\'d built at Acme.'), false);
      strict.strictEqual(__reportsNoPastWorkForTests('In this job I would ship approved plans, having led the team.'), false);
    },
  },
  {
    // Review 2026-12-08: the target tail may not supply the one shared term.
    name: 'posting-facing clauses: a word of the target tail does not ground an unrelated opener',
    run() {
      const posting = 'Acme needs reliable dispatch rosters for freight routes. Delivery of rosters is core.';
      const quote = 'I maintained dispatch rosters for freight routes and handled delivery of reports to the team.';
      rejects('I maintained dispatch rosters for freight routes. I have worked on quantum compilers for satellites, which is the delivery this role asks for.', /unrelated/u, { posting, quote });
    },
  },
  {
    // A reading that restates the posting is accepted when it carries no claim; one that adds a first-person claim is graded.
    name: 'posting-facing clauses: "I read the main need of this role as ..." reads the posting back; a first-person claim in it stays graded',
    run() {
      const posting = `${POSTING} The developer takes a delivery plan and ships Terraform changes.`;
      const bare = 'I maintained dispatch rosters for freight routes and coordinated updates with the team.';
      accepts(`I read the main need of this role as a developer who can take a delivery plan and ship Terraform changes, using Kafka tooling with judgment about what it produces. I maintained ${WORK}.`, { posting, quote: `${bare} Adopted Kafka tooling in day-to-day development of other services.` });
      rejects(`I read the main need of this role as a developer who can take an approved plan, and I approved plans for Terraform changes. I maintained ${WORK}.`, /approved|Terraform|decision|unrelated/u, { posting, quote: bare });
      rejects(`I read the main need of this role as someone who ships Terraform changes, as I did when I led the team. I maintained ${WORK}.`, /led|Terraform|leadership|unrelated/u, { posting, quote: bare });
    },
  },
  {
    // Review 2026-12-08 (second): the intent reading blanked every past verb of the sentence, so a past-work claim
    // coordinated onto an intent sentence ("... and founded Acme", "; trained 12 engineers", "as someone who led
    // teams", "work that saved Acme ...", "were built by this applicant", "as a certified PMP") was accepted.
    // No past word of an intent sentence is blanked now; every one is read as a claim.
    name: 'posting-facing clauses: a past-work claim appended to an intent sentence is still a claim, whatever carries it',
    run() {
      const quote = 'Maintained dispatch rosters for freight routes and coordinated updates with the team.';
      const posting = 'Northwind Labs needs engineers for dispatch rosters on freight routes. The engineer will improve rosters, ship tested code, and own the delivery pipeline. Freight Systems Engineer II.';
      const extra = { quote, posting };
      const rx = /unsupported|unrelated|names|shares no|figure|count|credential|clause|ownership|authorship|qualifier|leadership|Acme/u;
      const head = 'In this job I would improve dispatch rosters';
      for (const tail of [
        'and founded Acme.', 'and saved Acme 2 million dollars.', 'and trained 12 engineers.', 'and shipped the Acme platform.',
        'and led teams of 12 doing it.', ', and led teams of 12.', 'and managed freight teams.', 'and previously managed freight teams.',
        'and have managed freight teams.', 'and have owned the freight roadmap.', 'and had owned the freight roadmap.',
        'and also saved Acme millions.', 'and in the past ran Acme.', 'and have previously founded Acme.',
        '; founded Acme.', '; saved Acme 2 million dollars.', '; trained 12 engineers.', '; shipped the Acme platform.',
        ', as someone who has led teams of 12.', ', as someone who led teams of 12.', ', as someone who founded Acme.',
        ', as an engineer who saved Acme 2 million dollars.', ', as an engineer who trained 12 engineers.',
        ', a field that shipped the Acme platform.', ', a field that founded Acme.',
        ', as a certified PMP.', ', as a certified PMP and AWS architect.', ', as a published author on rosters.',
      ]) rejects(`${head} ${tail}`.replace(' ,', ',').replace(' ;', ';'), rx, extra);
      for (const whole of [
        'In this job I would continue the dispatch roster work that delivered 3x throughput.',
        'In this job I would continue the work that saved Acme 2 million dollars.',
        'In this job I would extend the dispatch rosters that ran at Acme.',
        'In this job I would improve dispatch rosters, a roster platform that delivered 3x throughput at Acme.',
        'In this job I would apply lessons learned shipping rosters at Acme.',
        "In this job I would apply the dispatch roster lessons learned running Acme's platform.",
        // A passive about the candidate that never says "I", "me" or "my".
        'In this job I would improve dispatch rosters; the Acme rosters were built by this applicant.',
        'In this job the Acme rosters I would improve were built by the candidate.',
        "In this job I would improve dispatch rosters; Acme's rosters were designed by yours truly.",
      ]) rejects(whole, rx, extra);
      strict.strictEqual(__reportsNoPastWorkForTests('In this job I would improve rosters and founded Acme.'), false);
      strict.strictEqual(__reportsNoPastWorkForTests('In this job I would improve rosters, as a certified PMP.'), false);
      strict.strictEqual(__reportsNoPastWorkForTests('In this job I would improve rosters, the founded Acme team.'), false);
    },
  },
  {
    // Review 2026-12-08 (second): "I read <the role> as ..." is removed as a hedge only while what it introduces is
    // about the target: no past work, no figure, no first-person word.
    name: 'posting-facing clauses: "I read the role as ..." does not lend the posting\'s voice to a claim about the candidate',
    run() {
      const quote = 'Maintained dispatch rosters for freight routes and coordinated updates with the team.';
      const posting = 'Northwind Labs needs engineers for dispatch rosters on freight routes. The engineer will improve rosters, ship tested code, and own the delivery pipeline. Freight Systems Engineer II.';
      const extra = { quote, posting };
      const rx = /unsupported|unrelated|names|shares no|figure|count|clause|ownership|leadership|qualifier|40|12/u;
      rejects('I maintained dispatch rosters. I read the main need of this role as someone who has led teams of 12.', rx, extra);
      rejects('I maintained dispatch rosters. I read the main need of this role as someone who founded Acme.', rx, extra);
      rejects('I read the role as needing dispatch rosters that cut triage time by 40 percent.', rx, extra);
      rejects('The role\'s main need, as I read it, is someone who has led teams of 12.', rx, extra);
    },
  },
  {
    // The tail of a sentence, after a colon, is not the start of a new sentence: a name there is the candidate's to prove.
    name: 'posting-facing clauses: a name after a colon is not excused as the start of a sentence',
    run() {
      const quote = 'Maintained dispatch rosters for freight routes and coordinated updates with the team.';
      const posting = 'Northwind Labs needs engineers for dispatch rosters on freight routes. The role is built around reliable roster tooling and the management of rosters. Freight Systems Engineer II.';
      rejects('I maintained dispatch rosters, the workflow this position is built around: Kafka.', /Kafka/u, { quote, posting });
      rejects('I maintained dispatch rosters: Kafka.', /Kafka/u, { quote, posting });
    },
  },
  {
    // Review 2026-12-08 (third): a candidate-attribute phrase hung off an intent sentence ("armed with a founded startup",
    // "bringing a trained team", "in addition to led teams", "after the acquired company", "the Acme-built rosters")
    // keeps the verb that makes it a claim. Participles in intent sentences are not blanked at all now.
    name: 'posting-facing clauses: a candidate-attribute phrase hung on an intent sentence keeps its past verb',
    run() {
      const quote = 'Maintained dispatch rosters for freight routes and coordinated updates with the team.';
      const posting = 'Northwind Labs needs engineers for dispatch rosters on freight routes. The engineer will improve rosters, ship tested code, and own the delivery pipeline. Freight Systems Engineer II.';
      const extra = { quote, posting };
      const rx = /unsupported|unrelated|names|shares no|figure|count|credential|clause|ownership|authorship|qualifier|leadership|Acme|Harvard|MIT|PMP|CPA|Google/u;
      const head = 'In this job I would improve dispatch rosters';
      for (const tail of [
        ', armed with a managed budget of two million dollars', ', bringing a trained team of twelve', ', armed with a trained team of twelve engineers',
        ' from a Harvard-trained background', ', from an MIT-trained background', ' with a PMP-certified approach', ' with a CPA-licensed approach',
        ', from a Google-certified background', ', bringing an awarded patent', ', bringing a patented algorithm', ', bringing a published paper on routing',
        ', bringing a promoted record of ten years', ', from a founded startup', ', armed with a launched startup', ', with an acquired company behind it',
        ', armed with a deployed platform at Acme', ', armed with a shipped product', ', from a trained team of 12', ', with a promoted position at Acme',
        ', in addition to led teams of twelve', ', in addition to founded startups', ', in addition to shipped products at Acme', ', thanks to managed budgets of two million dollars',
        ', due to founded startups', ', owing to shipped work at Acme', ', similar to launched products at Acme', ', relative to led teams of twelve',
        ', to led teams of twelve engineers', ', to managed budgets of two million dollars', ', to deployed systems',
        ', after the founded company', ', after a launched startup', ', after an acquired company', ', after a shipped product at Acme', ', following a founded startup',
        ', given a founded company', ', given the led teams', ', given the shipped products', ', unlike the led teams', ', beyond the managed budgets', ', past the founded startup',
        ' for a launched product serving 4 million users', ', bringing the trained engineers', ', as I would the founded startup', ' the way the founded company did',
        ', and bring a shipped product to Acme',
      ]) rejects(`${head}${tail}.`, rx, extra);
      // A hyphenated or adverb-prefixed participle carries a name or an earlier date of work.
      for (const whole of [
        'In this job I would improve the Acme-built rosters.', 'In this job I would improve the Acme-founded rosters.', 'In this job I would improve rosters with a team-led approach.',
        'In this job I would improve a Google-certified rosters.', 'In this job I would improve the recently shipped rosters.', 'In this job I would improve the previously launched rosters.',
        'In this job I would review the previously founded companies.',
        // "keep ... <participle>" with a result or a place after it.
        'In this job I would keep rosters tested and improved by 40 percent.', 'In this job I would keep rosters improved by 40%.',
        'In this job I would keep the system improved, cutting cost by 30%.', 'In this job I would keep the system deployed at Acme.',
      ]) rejects(whole, rx, extra);
      const stated = { quote, posting: `${posting} Each approved plan is shipped by the team; changes are tested and documented.` };
      // A participle neither the quotes nor the posting use is the candidate's own, even in the shape above.
      rejects('In this job I would take each founded plan to market and review every change.', rx, stated);
    },
  },
  {
    // Review 2026-12-08 (third): a present passive in a clause about the target is the target's state, unless the candidate is its agent.
    name: 'posting-facing clauses: "this role is built by me" is the candidate\'s own authorship, not the posting\'s state',
    run() {
      const posting = 'Northwind Labs needs a Freight Systems Engineer II for the Routing team. The role requires 5 years of Kafka. The engineer will own the dispatch roster service, improve rosters and ship tested code.';
      const quote = 'Maintained dispatch rosters for freight routes. Coordinated updates with the team.';
      const extra = { quote, posting };
      const rx = /unsupported|unrelated|leadership|authorship|ownership|led|built|founded|owned|architected|shares no/u;
      for (const whole of [
        'I coordinated updates with the team, and the position is led by me.', 'I maintained dispatch rosters for freight routes, and this role is built by me.',
        'I maintained dispatch rosters for freight routes, since this role is co-founded by me.', 'I maintained dispatch rosters for freight routes, a service this position is owned by me.',
        'I maintained dispatch rosters for freight routes, as the job is built by me.', 'I maintained dispatch rosters for freight routes, and the role is architected by me.',
      ]) rejects(whole, rx, extra);
      // The same passive with another agent, or none, is still the posting's state.
      accepts('I maintained dispatch rosters for freight routes, the workflow this position is built around.', extra);
    },
  },
  {
    // Review 2026-12-08: "I read the role as ..." keeps its first-person word, so a reading that adds a name, a count, a
    // credential or an authority, or that the candidate continues ("; mine is current"), is graded as a claim. A wider
    // reading frame was tried that day and removed: five adversarial rounds kept finding claims it let through.
    name: 'posting-facing clauses: "I read the role as ..." stays graded, and may not carry an invented name, tenure or credential',
    run() {
      const posting = 'Northwind Labs needs a Freight Systems Engineer II for the Routing team. The role requires 5 years of Kafka, an AWS Solutions Architect certification, and authority to approve production releases. The engineer will own the dispatch roster service, improve rosters and ship tested code.';
      const quote = 'Maintained dispatch rosters for freight routes. Coordinated updates with the team.';
      const extra = { quote, posting };
      const rx = /names|unsupported|unrelated|credential|count|figure|clause|ownership|qualifier|authorship|shares no/u;
      for (const reading of [
        'I read the role as someone with twelve years of Kafka.', 'I read the role as a Kafka veteran of two decades.', 'I read the role as a PMP-certified engineer.',
        'I read the role as an engineer with a PhD from MIT.', 'I read the role as someone with Top Secret clearance.', 'I read the role as a former Acme director.',
        'I read the role as the lead engineer of Acme.', 'I read the role as someone already running Kafka at Acme.',
      ]) rejects(`I coordinated updates with the team. ${reading}`, rx, extra);
      // A credential or authority the posting states is still not read back in the posting's voice (round 5): the candidate's
      // own assertion can follow it with no word the gate reads as a claim. These keep the HEAD reading.
      const R = 'I coordinated updates with the team. I read the role as one requiring the AWS Solutions Architect certification';
      for (const whole of [
        `${R}.`, `${R}; mine is current.`, `${R}; I already carry it.`, `${R}. Mine matched.`, `${R}. Same for me.`,
        `${R}; this applicant holds it.`, `${R}, work this applicant has done for years.`,
        'I coordinated updates with the team. I read the role as one needing authority to approve production releases. Mine matched.',
        "I coordinated updates with the team. I read this role as needing someone who coordinates updates with the team and holds a master's.",
        'I coordinated updates with the team. I read the role as a former Kafka committer.',
        'I coordinated updates with the team. I read the role as for a Kafka expert with a Northwind background.',
        'This role is built around dispatch rosters I sold.', 'This role is built around dispatch rosters I rebuilt.',
      ]) rejects(whole, rx, extra);
      // The first-person continuation of the same sentence keeps the reading graded.
      rejects('I coordinated updates with the team, and I read the role as one requiring the AWS Solutions Architect certification, which I hold.', rx, extra);
    },
  },
];
