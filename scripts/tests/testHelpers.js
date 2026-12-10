

import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Shared body of the fixture helpers. `assertResult` runs while the JSDOM
// window is still open, so a caller's sample assertions can still reach it.
function evalFixtureExtractor({ name, file, extractor }, assertResult) {
  const html = fs.readFileSync(path.resolve(file), 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://example.com',
    runScripts: 'outside-only',
  });
  try {
    // Extractors return either a bare array or { items, yieldStats } — mirror
    // the browserPool unwrap so the fixture asserts on the items array.
    const raw = dom.window.eval(extractor);
    const result = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : raw);
    assert(Array.isArray(result), `${name}: extractor did not return an array (or { items })`);
    assertResult(result);
    return { count: result.length, sample: result[0] };
  } finally {
    dom.window.close();
  }
}

export function runExtractorFixtureTest({ name, file, extractor, minCount = 1, sampleAssert = null }) {
  return evalFixtureExtractor({ name, file, extractor }, result => {
    assert(result.length >= minCount, `${name}: expected at least ${minCount} result(s), got ${result.length}`);
    if (sampleAssert) sampleAssert(result[0], result);
  });
}

export function runZeroResultFixtureTest({ name, file, extractor }) {
  const { count } = evalFixtureExtractor({ name, file, extractor }, result => {
    assert(result.length === 0, `${name}: expected 0 results, got ${result.length}`);
  });
  return { count };
}

/**
 * Run a test with INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1 and
 * INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1, so each Indeed and each
 * Glassdoor country site has its own scrape slot and browser folder (the
 * default shares one per platform), and restore the prior values afterwards.
 */
export async function withIndeedSitesSeparate(fn) {
  const keys = ['INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS', 'INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS'];
  const prior = keys.map(key => process.env[key]);
  for (const key of keys) process.env[key] = '1';
  try {
    return await fn();
  } finally {
    keys.forEach((key, index) => {
      if (prior[index] === undefined) delete process.env[key];
      else process.env[key] = prior[index];
    });
  }
}

/** Wrap the named tests of a list so they run with Indeed and Glassdoor country sites separate. */
export function indeedSitesSeparateFor(tests, names) {
  const wanted = new Set(names);
  const missing = [...wanted].filter(name => !tests.some(test => test.name === name));
  if (missing.length) throw new Error(`indeedSitesSeparateFor: no test named ${missing.join(', ')}`);
  return tests.map(test => (wanted.has(test.name)
    ? { ...test, run: (...args) => withIndeedSitesSeparate(() => test.run(...args)) }
    : test));
}
