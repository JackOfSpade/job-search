// Tab / Shift+Tab in the generated Application.html editor nest and lift list
// items, the way a word processor makes sub-bullets. jsdom has no real caret
// movement, so each test places a selection and dispatches the keydown the
// browser would send. Every fixture is synthetic.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildResumeDocument, sanitizeDocumentMainHtml } from '../../apps/job-board/electron/ipc/resumeHtml.js';

const LETTER = {
  name: 'Sample Person',
  contact: ['sample@example.test'],
  salutation: 'Dear Hiring Team,',
  closing: 'Sincerely,',
  paragraphs: ['First synthetic letter paragraph.'],
};
const RESUME_MAIN = '<main class="page"><header class="resume-header"><h1 class="name">Sample Person</h1></header>'
  + '<section class="section"><p>Intro line.</p><ul class="highlights">'
  + '<li>One</li><li>Two</li><li>Three</li><li>Four</li></ul>'
  + '<ol class="steps-test"><li>Alpha</li><li>Beta</li></ol></section></main>';
const BUNDLE = { company: 'Sample Co', candidateName: 'Sample Person', jobUrl: 'https://example.test/job', jobMarkdown: '# Job\n' };

const open = docId => {
  const errors = [];
  const html = buildResumeDocument({ resumeMainHtml: RESUME_MAIN, coverLetter: LETTER, variantAttrs: '', docId, downloadBundle: BUNDLE });
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://application-editor-list-indent.local/Application.html',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.addEventListener('error', event => errors.push(event.error?.message || event.message));
      window.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
      window.CSS = { supports: () => true };
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.document.fonts = { ready: Promise.resolve(), check: () => true, load: async () => [], status: 'loaded', forEach() {} };
      Object.defineProperty(window, 'print', { value() {} });
    },
  });
  assert.deepEqual(errors, [], `the page script must not throw: ${errors.join(' | ')}`);
  const panel = dom.window.document.querySelector('[data-ic-document-panel="resume"] main');
  return { dom, panel };
};
const itemNamed = (panel, text) => [...panel.querySelectorAll('li')].find(li => li.firstChild?.textContent === text);
const select = (dom, startNode, startOffset, endNode = startNode, endOffset = startOffset) => {
  const range = dom.window.document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = dom.window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
};
const tab = (dom, panel, shiftKey = false) => {
  const event = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey });
  panel.dispatchEvent(event);
  return event;
};
// Outline of a list as nested arrays: 'Two' or ['Two', [children]].
const outline = list => [...list.children].map(li => {
  const text = li.firstChild?.textContent;
  const nested = [...li.children].find(child => child.localName === 'ul' || child.localName === 'ol');
  return nested ? [text, nested.localName, outline(nested)] : text;
});

export default [
  {
    name: 'Tab nests a bullet under the one above; Shift+Tab lifts it back; undo restores',
    run() {
      const { dom, panel } = open('list-indent-a');
      try {
        const highlights = panel.querySelector('.highlights');
        select(dom, itemNamed(panel, 'Two').firstChild, 1);
        assert.equal(tab(dom, panel).defaultPrevented, true, 'Tab inside a list stays in the document');
        assert.deepEqual(outline(highlights), [['One', 'ul', ['Two']], 'Three', 'Four']);
        assert.equal(highlights.querySelector('li ul').className, '', 'the nested list does not copy the parent class');
        const selection = dom.window.getSelection();
        assert.equal(selection.anchorNode, itemNamed(panel, 'Two').firstChild, 'the caret stays in the moved item');
        assert.equal(selection.anchorOffset, 1);

        select(dom, itemNamed(panel, 'Three').firstChild, 0);
        tab(dom, panel);
        assert.deepEqual(outline(highlights), [['One', 'ul', ['Two', 'Three']], 'Four'], 'a second indent joins the existing sub-list');

        select(dom, itemNamed(panel, 'Two').firstChild, 0);
        tab(dom, panel, true);
        assert.deepEqual(outline(highlights), ['One', ['Two', 'ul', ['Three']], 'Four'], 'items after a lifted one stay nested under it');

        assert.equal(dom.window.icEditHistory.depth('resume').past, 4, 'each Tab is one undo step');
        dom.window.icEditHistory.undo('resume');
        const restored = dom.window.document.querySelector('[data-ic-document-panel="resume"] .highlights');
        assert.deepEqual(outline(restored), [['One', 'ul', ['Two', 'Three']], 'Four']);
      } finally { dom.window.close(); }
    },
  },
  {
    name: 'the first item, a top-level Shift+Tab and Tab outside a list change nothing',
    run() {
      const { dom, panel } = open('list-indent-b');
      try {
        const highlights = panel.querySelector('.highlights');
        const before = highlights.innerHTML;
        select(dom, itemNamed(panel, 'One').firstChild, 0);
        assert.equal(tab(dom, panel).defaultPrevented, true);
        assert.equal(tab(dom, panel, true).defaultPrevented, true);
        assert.equal(highlights.innerHTML, before);
        assert.equal(dom.window.icEditHistory.depth('resume').past, 1, 'no-op Tabs record nothing');
        select(dom, panel.querySelector('.section > p').firstChild, 0);
        assert.equal(tab(dom, panel).defaultPrevented, false, 'outside a list Tab keeps moving focus');
      } finally { dom.window.close(); }
    },
  },
  {
    name: 'a multi-item selection indents together and a numbered list nests as numbered',
    run() {
      const { dom, panel } = open('list-indent-c');
      try {
        const highlights = panel.querySelector('.highlights');
        select(dom, itemNamed(panel, 'Two').firstChild, 0, itemNamed(panel, 'Three').firstChild, 2);
        tab(dom, panel);
        assert.deepEqual(outline(highlights), [['One', 'ul', ['Two', 'Three']], 'Four']);
        const steps = panel.querySelector('ol');
        select(dom, itemNamed(panel, 'Beta').firstChild, 0);
        tab(dom, panel);
        assert.deepEqual(outline(steps), [['Alpha', 'ol', ['Beta']]]);
      } finally { dom.window.close(); }
    },
  },
  {
    name: 'saved edits keep nested and numbered lists through the server sanitizer',
    run() {
      const html = sanitizeDocumentMainHtml('<main class="page"><ul class="highlights"><li>One<ul><li>Two</li></ul></li></ul><ol><li>A<ol><li>B</li></ol></li></ol></main>');
      assert.ok(html.includes('<li>One<ul><li>Two</li></ul></li>'));
      assert.ok(html.includes('<ol><li>A<ol><li>B</li></ol></li></ol>'));
    },
  },
];
