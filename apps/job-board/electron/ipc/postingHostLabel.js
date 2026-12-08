// Label for the "View official job posting" link in Application.html. The URL
// is never changed here: this only explains a link whose host does not plainly
// belong to the company (e.g. Venmo's jobs on paypal.eightfold.ai).

// ATS hosts that name the employer in the first path segment rather than the host.
const PATH_ATS_HOSTS = [
  /(^|\.)greenhouse\.io$/i,
  /(^|\.)lever\.co$/i,
  /(^|\.)ashbyhq\.com$/i,
  /(^|\.)smartrecruiters\.com$/i,
  /(^|\.)workable\.com$/i,
  /(^|\.)bamboohr\.com$/i,
];
// ATS hosts whose leading subdomain is the employer's tenant.
const SUBDOMAIN_ATS_HOSTS = [
  /\.eightfold\.ai$/i,
  /\.myworkdayjobs\.com$/i,
  /\.myworkdaysite\.com$/i,
  /\.icims\.com$/i,
  /\.taleo\.net$/i,
  /\.successfactors\.(com|eu)$/i,
  /\.oraclecloud\.com$/i,
];
const RESERVED_TLD = /\.(test|example|invalid|localhost)$/i;
const LEGAL_SUFFIX = /\b(the|inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|plc|gmbh|ag|sa|nv|bv|lp|llp|pbc)\b\.?/gi;

export function letterDigitKey(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function companyKey(company) {
  const stripped = letterDigitKey(String(company || '').replace(LEGAL_SUFFIX, ' '));
  return stripped || letterDigitKey(company);
}

function parseHttpUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

// "Subsidiary: Venmo" (the value may be on the next line, as Eightfold renders it).
function postingSubsidiary(postingText) {
  const match = /(?:^|\n)[ \t*_]*Subsidiary[ \t*_]*:[ \t*_]*(?:\n[ \t]*)?([^\n]{1,80})/i.exec(String(postingText || ''));
  return match ? match[1].replace(/[*_]+/g, '').trim() : '';
}

// The parent's own spelling (e.g. "PayPal") when the posting text writes it as one word.
function spelledInText(key, postingText) {
  if (!key) return '';
  const words = String(postingText || '').match(/[A-Za-z0-9][A-Za-z0-9&.'-]*/g) || [];
  for (const word of words) {
    const clean = word.replace(/['.-]+$/g, '').replace(/'s$/i, '');
    if (letterDigitKey(clean) === key) return clean;
  }
  return '';
}

/**
 * @returns {{ host: string, hostLabel: string, showHost: boolean, note: string }}
 *   hostLabel is the host (plus the employer path segment on path-based ATS hosts);
 *   showHost is true only when a company is known and the link does not plainly name it.
 */
export function officialPostingHostLabel({ url, company, postingText } = {}) {
  const parsed = parseHttpUrl(url);
  const empty = { host: '', hostLabel: '', showHost: false, note: '' };
  if (!parsed) return empty;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const firstSegment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean)[0] || '');
  const pathAts = PATH_ATS_HOSTS.some(pattern => pattern.test(host));
  const subdomainAts = SUBDOMAIN_ATS_HOSTS.some(pattern => pattern.test(host));
  const hostLabel = pathAts && firstSegment ? `${host}/${firstSegment}` : host;
  const key = companyKey(company);
  if (!key) return { ...empty, host, hostLabel };
  // Reserved placeholder TLDs (RFC 2606/6761) are never a real careers site, so there is nothing to explain.
  if (RESERVED_TLD.test(host)) return { host, hostLabel, showHost: false, note: '' };
  const named = letterDigitKey(host).includes(key) || (pathAts && letterDigitKey(firstSegment).includes(key));
  if (named) return { host, hostLabel, showHost: false, note: '' };

  let note = '';
  const subsidiary = postingSubsidiary(postingText);
  const parentKey = subdomainAts ? letterDigitKey(host.split('.')[0])
    : pathAts ? letterDigitKey(firstSegment)
      : letterDigitKey(host.split('.').slice(-2, -1)[0]);
  if (subsidiary && companyKey(subsidiary) === key && parentKey && parentKey !== key) {
    const parent = spelledInText(parentKey, postingText);
    if (parent) note = `Posted on ${parent}'s careers site (${String(company).trim()} is a ${parent} company)`;
  }
  return { host, hostLabel, showHost: true, note };
}
