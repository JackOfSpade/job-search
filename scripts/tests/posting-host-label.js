// Tests for the host label on Application.html's "View official job posting"
// link: the pure helper `officialPostingHostLabel` (company/host matching, path
// and subdomain ATS hosts, the "Subsidiary:" note) and the rendered anchor for
// a mismatched host (Venmo on paypal.eightfold.ai) and a matching host (Stripe),
// where the markup must stay byte-identical to the pre-label anchor.
import { assert, buildResumeDocument } from '../test-dependencies.js';
import { officialPostingHostLabel } from '../../apps/job-board/electron/ipc/postingHostLabel.js';

const VENMO_URL = 'https://paypal.eightfold.ai/careers/job/274923559018';
const VENMO_NOTE = "Posted on PayPal's careers site (Venmo is a PayPal company)";
const VENMO_POSTING = 'Join PayPal and help millions move money.\nSubsidiary: Venmo\nLocation: Remote\n';

const RESUME_MAIN = '<main class="page"><section class="section"><h1 class="title">Jane Doe</h1>'
  + '<p class="role-summary">Engineer.</p></section></main>';

const renderApplication = (company, downloadBundle) => buildResumeDocument({
  resumeMainHtml: RESUME_MAIN,
  ledger: [],
  docId: 'posting-host-label-test',
  jobContext: { jobTitle: 'Platform Engineer', company },
  downloadBundle: { company, candidateName: 'Jane Doe', jobMarkdown: '# listing', ...downloadBundle },
});

const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1;
const officialAnchors = html => html.match(/<a class="ic-job-posting-link"[^>]*>[\s\S]*?<\/a>/g) || [];

export default [
  {
    name: 'host label: Venmo on paypal.eightfold.ai with a Subsidiary line shows host and note',
    run: () => {
      const result = officialPostingHostLabel({ url: VENMO_URL, company: 'Venmo', postingText: VENMO_POSTING });
      assert(result.showHost === true, 'a PayPal-hosted Venmo posting must show the host');
      assert(result.host === 'paypal.eightfold.ai', `host must be paypal.eightfold.ai, saw ${result.host}`);
      assert(result.hostLabel === 'paypal.eightfold.ai', `hostLabel must be paypal.eightfold.ai, saw ${result.hostLabel}`);
      assert(result.note === VENMO_NOTE, `unexpected note: ${JSON.stringify(result.note)}`);
    },
  },
  {
    name: 'host label: mismatched host without a Subsidiary line shows the host but no note',
    run: () => {
      const result = officialPostingHostLabel({ url: VENMO_URL, company: 'Venmo', postingText: 'Join PayPal and help millions move money.\n' });
      assert(result.showHost === true, 'the mismatched host must still be shown');
      assert(result.hostLabel === 'paypal.eightfold.ai', `hostLabel must be paypal.eightfold.ai, saw ${result.hostLabel}`);
      assert(result.note === '', `no Subsidiary line means no note, saw ${JSON.stringify(result.note)}`);
      const empty = officialPostingHostLabel({ url: VENMO_URL, company: 'Venmo' });
      assert(empty.showHost === true && empty.note === '', 'missing posting text must yield showHost true and an empty note');
    },
  },
  {
    name: 'host label: "Subsidiary:" with the value on the next line (Eightfold layout) still yields the note',
    run: () => {
      const text = 'Join PayPal and help millions move money.\nSubsidiary:\nVenmo\nLocation: Remote\n';
      const result = officialPostingHostLabel({ url: VENMO_URL, company: 'Venmo', postingText: text });
      assert(result.showHost === true, 'host must be shown');
      assert(result.note === VENMO_NOTE, `next-line subsidiary must yield the note, saw ${JSON.stringify(result.note)}`);
    },
  },
  {
    name: 'host label: a host that plainly names the company is not shown',
    run: () => {
      const cases = [
        ['https://stripe.com/jobs/listing/x/123', 'Stripe'],
        ['https://stripe.com/jobs/listing/x/123', 'Stripe, Inc.'],
        ['https://boards.greenhouse.io/stripe/jobs/1', 'Stripe'],
        ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1', 'Acme Corp'],
      ];
      for (const [url, company] of cases) {
        const result = officialPostingHostLabel({ url, company, postingText: '' });
        assert(result.showHost === false, `${company} on ${url} must not show the host`);
        assert(result.note === '', `${company} on ${url} must have no note`);
      }
      // Control: the same company on a different host is shown, so the checks above are not vacuous.
      assert(officialPostingHostLabel({ url: 'https://careers.other-corp.com/jobs/1', company: 'Stripe' }).showHost === true, 'an unrelated host must be shown');
      // Reserved placeholder TLDs (.test) are never labelled, which keeps fixture links in other suites unchanged.
      assert(officialPostingHostLabel({ url: 'https://careers.example.test/official', company: 'Acme' }).showHost === false, 'a reserved .test host must not be labelled');
    },
  },
  {
    name: 'host label: path-based ATS naming a different employer shows host plus employer segment',
    run: () => {
      const result = officialPostingHostLabel({ url: 'https://boards.greenhouse.io/paypal/jobs/1', company: 'Venmo', postingText: '' });
      assert(result.showHost === true, 'a greenhouse board for another employer must show the host');
      assert(result.hostLabel === 'boards.greenhouse.io/paypal', `hostLabel must carry the employer segment, saw ${result.hostLabel}`);
      assert(result.host === 'boards.greenhouse.io', `host must stay the bare host, saw ${result.host}`);
    },
  },
  {
    name: 'host label: matching compares letters and digits only',
    run: () => {
      const mismatch = officialPostingHostLabel({ url: 'https://pg.com/careers/1', company: 'Procter & Gamble', postingText: '' });
      assert(mismatch.showHost === true, 'pg.com does not contain "proctergamble" and must be shown');
      const match = officialPostingHostLabel({ url: 'https://proctergamble.wd5.myworkdayjobs.com/en-US/x/job/1', company: 'Procter & Gamble', postingText: '' });
      assert(match.showHost === false, 'proctergamble.wd5.myworkdayjobs.com matches "Procter & Gamble" once punctuation is dropped');
    },
  },
  {
    name: 'host label: no company or an invalid / non-http URL never shows a host',
    run: () => {
      for (const company of ['', '   ', undefined, null]) {
        const result = officialPostingHostLabel({ url: VENMO_URL, company, postingText: VENMO_POSTING });
        assert(result.showHost === false && result.note === '', `company ${JSON.stringify(company)} must not show a host`);
      }
      for (const url of ['not a url', '', undefined, 'ftp://paypal.eightfold.ai/job/1', 'javascript:alert(1)', '/careers/job/1']) {
        const result = officialPostingHostLabel({ url, company: 'Venmo', postingText: VENMO_POSTING });
        assert(result.showHost === false, `url ${JSON.stringify(url)} must not show a host`);
        assert(result.note === '' && result.hostLabel === '', `url ${JSON.stringify(url)} must yield an empty label`);
      }
      assert(officialPostingHostLabel().showHost === false, 'no arguments must not show a host');
    },
  },
  {
    name: 'host label render: Venmo official link keeps its href and names the host with a note',
    run: () => {
      const html = renderApplication('Venmo', {
        officialPosting: { level: 'L2', sourceUrl: VENMO_URL },
        jobMarkdown: '# Engineer\n\nJoin PayPal and help millions move money.\n\nSubsidiary: Venmo\n',
      });
      const anchors = officialAnchors(html);
      assert(anchors.length === 1, `expected exactly one official posting anchor, saw ${anchors.length}`);
      const anchor = anchors[0];
      assert(anchor.includes(`href="${VENMO_URL}"`), `href must equal the unchanged URL: ${anchor}`);
      const text = anchor.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
      assert(text.includes('View official job posting'), `anchor text must keep the label: ${text}`);
      assert(text.includes('· paypal.eightfold.ai'), `anchor text must name the host: ${text}`);
      assert(anchor.includes('<span class="ic-job-posting-host">&nbsp;· paypal.eightfold.ai</span>'), `host span missing: ${anchor}`);
      assert(anchor.includes(' data-ic-posting-host="paypal.eightfold.ai"'), `data attribute missing: ${anchor}`);
      assert(countOccurrences(html, 'data-ic-posting-host="paypal.eightfold.ai"') === 1, 'the data attribute must appear on one element only');
      const note = `<p class="ic-job-posting-note">${VENMO_NOTE}</p>`;
      assert(html.includes(`<div class="ic-job-posting-links">${anchor}${note}</div>`), 'anchor and note must be wrapped together in div.ic-job-posting-links');
    },
  },
  {
    name: 'host label render: Stripe official link keeps the pre-label anchor markup exactly',
    run: () => {
      const url = 'https://stripe.com/jobs/listing/backend/123';
      const html = renderApplication('Stripe', {
        officialPosting: { level: 'L2', sourceUrl: url },
        jobMarkdown: '# Backend Engineer\n\nSubsidiary: Stripe\n',
      });
      const anchors = officialAnchors(html);
      const expected = `<a class="ic-job-posting-link" href="${url}" target="_blank" rel="noopener noreferrer">View official job posting</a>`;
      assert(anchors.length === 1, `expected exactly one official posting anchor, saw ${anchors.length}`);
      assert(anchors[0] === expected, `anchor markup changed: ${anchors[0]}`);
      assert(!html.includes('<span class="ic-job-posting-host"'), 'no host span may be rendered for a matching host');
      assert(!html.includes('data-ic-posting-host'), 'no data-ic-posting-host attribute may be rendered');
      assert(!html.includes('<p class="ic-job-posting-note"'), 'no note paragraph may be rendered');
      assert(!html.includes('<div class="ic-job-posting-links"'), 'no links wrapper may be rendered');
    },
  },
];
