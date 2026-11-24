// Resolves the place a Job Search looks in.
import { deriveLocationParam, normalizeLocationInput } from '../../../src/utils/jobLocation.js';
import { callLLMText } from '../llm.js';
import { JOB_LOCATION_RESOLUTION_SCHEMA } from '../aiSchemas.js';

/**
 * Resolve only the board location. Target-role searches use this path so the
 * model is never asked to invent search-query variations whose output would be
 * discarded. Known Canadian/U.S. inputs are normalized without an LLM call;
 * typos, other countries, regions, remote phrasing, and country inference use a
 * narrow location-only response.
 */
export async function resolveJobSearchLocation(profile, preferredLocation, signal) {
  const location = String(preferredLocation || '').trim();
  const normalizedInput = normalizeLocationInput(location);
  if (normalizedInput.countryConflict) {
    throw new Error(`Preferred location "${location}" combines a Canadian province/territory with the United States, or a U.S. state with Canada. Correct the country and try again.`);
  }
  if (location && normalizedInput.countryCode) {
    return { canonicalLocation: normalizedInput.boardReady, locationModel: null };
  }

  const locationInstruction = location ? `
Resolve this free-form preferred job-search location: ${location}
It may be a city, state, region, remote/hybrid phrase, another country, or a typo (for example "denvr"). Correct typos and return a strictly place-shaped canonicalLocation. For U.S. cities use a 2-letter state code in stateCode and "City, ST" in display. For non-U.S. cities use the full province/region name and "City, Province, Country" in display. A bare state/province belongs in region. Remote-only uses isRemote=true and display="".` : `
No preferred location was supplied. Infer only the candidate's country from the professional profile (recent/dominant work location, stated location, or education). Return canonicalLocation with country populated and city/stateCode/region/display empty and isRemote=false. If the country genuinely cannot be inferred, return every string field empty.`;
  const meta = {};
  const result = await callLLMText(`
You resolve the geographic filter for a job search. Do not generate, suggest, or rewrite any job-search query.${locationInstruction}

Professional profile:
${JSON.stringify(profile || {})}

Return only { "canonicalLocation": { "city": "", "stateCode": "", "region": "", "country": "", "isRemote": false, "display": "" } }.`, {
    signal,
    task: 'job-search-location',
    responseSchema: JOB_LOCATION_RESOLUTION_SCHEMA,
    meta,
  });
  const struct = (result && typeof result.canonicalLocation === 'object' && result.canonicalLocation) || {};
  return {
    canonicalLocation: deriveLocationParam(struct, location),
    // The COUNTRY survives even when the flattened param does not. A remote-only
    // search returns '' from deriveLocationParam (correctly — "Remote, United
    // States" must never reach a board's location field), which used to erase
    // the market entirely: Glassdoor then resolved no locId, its applied-location
    // proof went inert, and the .com→.ca geo-redirect silently decided which
    // country's jobs came back. Kept separate so it can pin the market without
    // narrowing a remote search.
    canonicalCountry: String(struct?.country || '').trim(),
    locationModel: meta.model || null,
  };
}
