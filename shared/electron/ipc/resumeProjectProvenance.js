// Source-owned project headings in career data, and the check that a resume keeps them.
import { JSDOM } from 'jsdom';

export function normalizeCareerDataText(value) {
  // Career data reaches us as the transcribed corpus, so headings keep their
  // markdown emphasis. Strip only the decoration; never the words.
  return String(value || '')
    .replace(/[*_`#]+/g, ' ')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim();
}

// A project category can carry factual provenance just as an employer heading
// does. Calling source-labelled work merely "Projects" or "Selected Projects"
// erases the distinction between independent, employer-owned, academic, and
// community work. Keep this parser deliberately conservative: it recognizes
// only an explicit attribution-bearing project heading and only associates a
// rendered project when its displayed name begins a source line inside that
// heading's own region. A generic `Projects` heading is deliberately not a
// provenance category, so the validator never invents an attribution.
export const PROJECT_PROVENANCE_HEADING_RE = /^(?:personal|professional|academic|school|coursework|student|volunteer(?:ing)?|work|client|employer(?:[-\s]owned)?|open[-\s]?source)\s+projects?$/iu;

export const OPEN_SOURCE_PROJECTS_HEADING_RE = /^open[-\s]?source(?:\s+projects?)?$/iu;

export const PROJECT_SHAPED_SECTION_HEADING_RE = /^(?:(?:selected|featured)\s+)?(?:(?:personal|professional|academic|school|coursework|student|volunteer(?:ing)?|work|client|employer(?:[-\s]owned)?|open[-\s]?source)\s+)?(?:projects?|systems?)$/iu;

export const CAREER_DATA_FILE_BOUNDARY_RE = /^={3,}\s*FILE\s*:/iu;

export const PLAIN_CAREER_SECTION_HEADING_RE = /^(?:summary|profile|experience|work experience|professional experience|employment|skills|education|certifications?|awards?|publications?|volunteer(?:ing)?|projects?|selected projects?|personal projects?)$/iu;

export function isProjectProvenanceHeading(label) {
  return PROJECT_PROVENANCE_HEADING_RE.test(label) || OPEN_SOURCE_PROJECTS_HEADING_RE.test(label);
}

export function cleanCareerDataHeading(value) {
  return normalizeCareerDataText(value)
    .replace(/^(?:\*\*|__|`)+|(?:\*\*|__|`)+$/gu, '')
    .replace(/\s*[:：]\s*$/u, '')
    .trim();
}

export function careerDataMarkdownHeading(value) {
  const match = /^\s{0,3}(#{1,6})[\t ]+(.+?)[\t ]*#*[\t ]*$/.exec(String(value || ''));
  if (!match) return null;
  const label = cleanCareerDataHeading(match[2]);
  return label ? { level: match[1].length, label } : null;
}

export function careerDataProjectProvenanceRegions(careerData) {
  const lines = String(careerData || '').split(/\r?\n/);
  const regions = [];
  for (let index = 0; index < lines.length; index += 1) {
    const markdownHeading = careerDataMarkdownHeading(lines[index]);
    const plainLabel = markdownHeading ? '' : cleanCareerDataHeading(lines[index]);
    const heading = markdownHeading || (isProjectProvenanceHeading(plainLabel)
      ? { level: null, label: plainLabel }
      : null);
    if (!heading || !isProjectProvenanceHeading(heading.label)) continue;

    let end = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const candidateLine = lines[cursor];
      if (CAREER_DATA_FILE_BOUNDARY_RE.test(normalizeCareerDataText(candidateLine))) {
        end = cursor;
        break;
      }
      const nextMarkdownHeading = careerDataMarkdownHeading(candidateLine);
      if (nextMarkdownHeading && (heading.level == null || nextMarkdownHeading.level <= heading.level)) {
        end = cursor;
        break;
      }
      if (heading.level == null) {
        const nextPlainLabel = cleanCareerDataHeading(candidateLine);
        if (PLAIN_CAREER_SECTION_HEADING_RE.test(nextPlainLabel) || isProjectProvenanceHeading(nextPlainLabel)) {
          end = cursor;
          break;
        }
      }
    }
    regions.push({ label: heading.label, lines: lines.slice(index + 1, end) });
  }
  return regions;
}

export function projectIdentityKey(value) {
  return normalizeCareerDataText(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function projectProvenanceRegionContainsName(region, renderedName) {
  const needle = projectIdentityKey(renderedName);
  if (!needle || needle.length < 3) return false;
  return region.lines.some((rawLine) => {
    const sourceLine = String(rawLine || '')
      .replace(/^\s{0,3}#{1,6}[\t ]+/u, '')
      .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/u, '');
    const sourceKey = projectIdentityKey(sourceLine);
    return sourceKey === needle || sourceKey.startsWith(`${needle} `);
  });
}

// A title alone is only enforceable when it maps to exactly one source
// attribution. The same name can legitimately occur under Personal Projects
// and Open Source (or in separate imported files), and guessing which one the
// writer meant would turn a provenance guard into a false rejection.
export function projectProvenanceRegionForRenderedName(regions, renderedName) {
  const matches = regions.filter(region => projectProvenanceRegionContainsName(region, renderedName));
  const labels = new Set(matches.map(region => projectIdentityKey(region.label)));
  return labels.size === 1 ? matches[0] : null;
}

/**
 * Return the exact, source-owned project provenance heading for a displayed
 * name when it is unambiguous. The structured paste renderer uses this same
 * parser as final import, preventing divergent treatment of nested Markdown,
 * plain section boundaries, and multi-file career-data imports.
 */
export function careerDataProjectProvenanceHeadingForName(careerData, renderedName) {
  return projectProvenanceRegionForRenderedName(
    careerDataProjectProvenanceRegions(careerData),
    renderedName,
  )?.label || '';
}

export function directSectionHeading(section) {
  for (const child of Array.from(section?.children || [])) {
    if (child.classList?.contains('section-head')) {
      const heading = child.querySelector('h2');
      if (heading) return normalizeCareerDataText(heading.textContent);
    }
    if (child.tagName === 'H2') return normalizeCareerDataText(child.textContent);
  }
  return '';
}

export function projectCandidateNamesForSection(section, renderedHeading) {
  const selector = '.project-name, .project > h3, .project > .title';
  const candidates = Array.from(section.querySelectorAll(selector));
  // Some older writers used role-shaped markup for projects. Keep catching
  // that malformed project section, but never treat a genuine Experience role
  // title as a project simply because it shares a name with one.
  if (PROJECT_SHAPED_SECTION_HEADING_RE.test(renderedHeading)) {
    candidates.push(...section.querySelectorAll('article.role .title'));
  }
  return [...new Set(candidates
    .map(node => normalizeCareerDataText(node.textContent))
    .filter(Boolean))];
}

/**
 * Reject a résumé that strips explicit source attribution from a retained
 * project. Optional projects may still be omitted; this gate applies only when
 * a displayed project name maps unambiguously to a source line under an
 * explicit provenance-bearing project heading.
 */
export function resumeProjectProvenanceFailures(mainHtml, careerData) {
  const projectRegions = careerDataProjectProvenanceRegions(careerData);
  if (!projectRegions.length) return [];

  const dom = new JSDOM(String(mainHtml || ''));
  const problems = [];
  try {
    const main = dom.window.document.querySelector('main.page') || dom.window.document.querySelector('main');
    if (!main) return [];
    const sections = Array.from(main.children).filter(child => child.matches?.('section.section'));
    for (const section of sections) {
      const renderedHeading = directSectionHeading(section);
      const renderedHeadingKey = projectIdentityKey(renderedHeading);
      const candidateNames = projectCandidateNamesForSection(section, renderedHeading);
      if (!candidateNames.length) continue;

      const mismatchesByRegion = new Map();
      for (const name of candidateNames) {
        const region = projectProvenanceRegionForRenderedName(projectRegions, name);
        if (!region || renderedHeadingKey === projectIdentityKey(region.label)) continue;
        const regionKey = projectIdentityKey(region.label);
        const names = mismatchesByRegion.get(regionKey) || { region, names: [] };
        names.names.push(name);
        mismatchesByRegion.set(regionKey, names);
      }
      for (const { region, names: matchedNames } of mismatchesByRegion.values()) {
        const shown = renderedHeading ? `“${renderedHeading}”` : 'a section with no heading';
        problems.push(
          `${matchedNames.join(', ')} ${matchedNames.length === 1 ? 'is' : 'are'} identified under “${region.label}” in the career data but presented under ${shown}. `
          + `Preserve the provenance-bearing heading exactly as “${region.label}”; selecting only some projects does not erase their source attribution or make them generic selected work.`,
        );
      }
    }
  } finally {
    dom.window.close();
  }
  return [...new Set(problems)];
}
