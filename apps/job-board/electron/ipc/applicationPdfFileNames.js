import fs from 'node:fs';
import path from 'node:path';

// Saved application PDFs are named after the candidate ("Jack Wu Resume.pdf",
// "Jack Wu Cover Letter.pdf"): the file name is what an ATS candidate view and
// a recruiter's download folder show, and a bare "Resume.pdf" says nothing.
// Bundles saved before this change hold the fixed legacy names, so every reader
// resolves an existing file under either name, and a save that writes the new
// names removes the legacy pair from the same folder.
export const LEGACY_APPLICATION_PDF_FILE_NAMES = Object.freeze({
  resume: 'Resume.pdf',
  cover: 'Cover Letter.pdf',
});

const SUFFIX = Object.freeze({ resume: 'Resume.pdf', cover: 'Cover Letter.pdf' });
const MAX_NAME_CHARS = 80;

/** A candidate name made safe as a file-name prefix, or '' when none is usable. */
export function applicationPdfNamePrefix(candidateName) {
  const cleaned = String(candidateName ?? '')
    .normalize('NFC')
    // Path separators, characters Windows/macOS/Drive refuse, and controls.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^\.+/u, '')
    .trim();
  if (!cleaned || !/\p{L}/u.test(cleaned)) return '';
  return Array.from(cleaned).slice(0, MAX_NAME_CHARS).join('').trim();
}

/** File names a new save writes for this candidate. */
export function applicationPdfFileNames(candidateName) {
  const prefix = applicationPdfNamePrefix(candidateName);
  if (!prefix) return { ...LEGACY_APPLICATION_PDF_FILE_NAMES };
  return { resume: `${prefix} ${SUFFIX.resume}`, cover: `${prefix} ${SUFFIX.cover}` };
}

function isRegularFile(file) {
  try { return fs.lstatSync(file).isFile(); } catch { return false; }
}

// The one candidate-named file of this kind already in the folder, if exactly
// one exists. Used when the caller does not know the candidate name.
function soleNamedFile(dir, kind) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const suffix = ` ${SUFFIX[kind]}`;
  const matches = entries.filter(entry => entry.isFile() && entry.name.endsWith(suffix)
    && entry.name.length > suffix.length && !entry.name.startsWith('.'));
  return matches.length === 1 ? matches[0].name : null;
}

/**
 * Where this folder's résumé / cover-letter PDF lives (or would be written).
 * An existing candidate-named file wins, then an existing legacy file; with
 * neither present the candidate-named path is returned when the name is known.
 */
export function resolveApplicationPdfPaths(dir, candidateName = '') {
  const named = applicationPdfFileNames(candidateName);
  const result = {};
  for (const kind of ['resume', 'cover']) {
    const legacy = LEGACY_APPLICATION_PDF_FILE_NAMES[kind];
    const options = [named[kind], soleNamedFile(dir, kind), legacy].filter(Boolean);
    const existing = options.find(name => isRegularFile(path.join(dir, name)));
    result[kind] = path.resolve(dir, existing || named[kind]);
  }
  return result;
}
