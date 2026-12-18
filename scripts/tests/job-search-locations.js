import { assert } from '../test-dependencies.js';
import {
  getSearchLocation,
  hasRequiredLocations,
  locationValidationMessage,
  locationToLegacyText,
  legacyResidenceSnapshotFields,
  normalizeStructuredLocation,
  MAX_SEARCH_LOCATIONS,
  searchLocationPassKey,
  normalizeSearchLocations,
  getSearchLocations,
} from '../../shared/src/utils/jobSearchLocations.js';
import {
  PASS_ID_SEPARATOR,
  passMemberId,
  splitPassMemberId,
  PASS_STATE_FIELDS,
  buildPassMemberData,
  passPatchToCardPatch,
  listCardPasses,
  multiLocationSearchCountry,
  cardTagsSearchCountry,
} from '../../shared/src/utils/jobSearchPasses.js';

import { formatCompletionTimestamp } from '../../shared/src/utils/completionTimestamp.js';
import {
  buildLocationScrapeGroups,
  computeLocationScrapeDates,
} from '../../apps/job-search/src/nodes/jobsearch/locationScrapeGroups.js';
import {
  newExtraLocation,
  persistableExtraLocations,
  extraLocationsValidationMessage,
  searchLocationsDisplayText,
  canAddExtraLocation,
  legacyCountryOnConversion,
  duplicateLocationMessage,
} from '../../apps/job-search/src/nodes/jobsearch/searchLocationEdits.js';

import { nextJobSearchWindow } from '../../shared/src/utils/jobSearchRunPrep.js';
import fs from 'node:fs';
import path from 'node:path';

const SOURCE_EXTENSION = /\.(?:js|jsx|mjs|cjs|ts|tsx)$/;

function findCaseCollidingModules(dir, collisions = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const byKey = new Map();
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findCaseCollidingModules(full, collisions);
    } else if (SOURCE_EXTENSION.test(entry.name)) {
      const key = entry.name.replace(SOURCE_EXTENSION, '').toLowerCase();
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(full);
    }
  }
  for (const paths of byKey.values()) {
    if (paths.length > 1) collisions.push(paths);
  }
  return collisions;
}

export default [
  {
    name: 'Job Search structured locations normalize US/Canada without guessing other countries',
    run: () => {
      const usa = normalizeStructuredLocation({ city: 'Denver', subdivision: 'Colorado', country: 'USA' });
      assert(usa.country === 'United States' && usa.subdivision === 'Colorado' && usa.countryCode === 'US', 'US aliases and subdivisions normalize deterministically');
      assert(locationToLegacyText(usa) === 'Denver, Colorado, United States', 'legacy projection remains board-compatible');
      const foreign = normalizeStructuredLocation({ city: 'Leeds', subdivision: 'West Yorkshire', country: 'United Kingdom' });
      assert(foreign.subdivision === 'West Yorkshire' && foreign.countryCode === null, 'non-US/Canada subdivisions remain field-shaped for AI validation');
      return { usa, foreign };
    },
  },
  {
    name: 'Job Search legacy location text migrates safely',
    run: () => {
      assert(hasRequiredLocations({ country: 'Canada' }), 'a country-only search location makes a run valid');
      assert(locationValidationMessage({ country: 'Canada' }) === '', 'a country-only search location has no validation error');
      const legacy = getSearchLocation({ preferredLocation: 'Toronto, Ontario, Canada' });
      assert(legacy.city === 'Toronto' && legacy.country === 'Canada', 'legacy location text migrates safely');
      return { legacy };
    },
  },
  {
    name: 'Job Search dedicated country fields resolve US/Canada aliases',
    run: () => {
      const usa = normalizeStructuredLocation({ country: 'U.S.' });
      const canada = normalizeStructuredLocation({ country: 'CA' });
      const can = normalizeStructuredLocation({ country: 'CAN' });
      assert(usa.country === 'United States', 'U.S. resolves in the dedicated Country field');
      assert(canada.country === 'Canada' && can.country === 'Canada', 'CA and CAN resolve to Canada in the dedicated Country field');
      assert(hasRequiredLocations(canada), 'CA is a valid Canadian search location');
      assert(locationValidationMessage(canada) === '', 'the Canadian alias produces no location-validation error');
      return { usa: usa.country, canada: canada.country };
    },
  },
  {
    name: 'Job Search blocks only contradictory search locations and preserves legacy locations from empty structured shells',
    run: () => {
      const badSearch = normalizeStructuredLocation({ city: 'Denver', subdivision: 'Ontario', country: 'US' });
      assert(badSearch.countryConflict, 'Ontario + United States remains a deterministic conflict');
      assert(!hasRequiredLocations(badSearch), 'a deterministic search country/subdivision contradiction still blocks the run');
      assert(/search location combines/i.test(locationValidationMessage(badSearch)),
        'the blocking message identifies the contradictory search location');
      const missingSearch = normalizeStructuredLocation({ city: 'Toronto', subdivision: 'Ontario', country: '' });
      assert(!hasRequiredLocations(missingSearch), 'a missing search country still blocks the run');
      assert(/Enter a country for the search location/i.test(locationValidationMessage(missingSearch)),
        'the blocking message identifies the missing search country');
      const legacyShell = getSearchLocation({
        searchLocation: { city: '', subdivision: '', country: '' },
        preferredLocation: 'Toronto, Ontario, Canada',
      });
      assert(legacyShell.city === 'Toronto' && legacyShell.subdivision === 'Ontario' && legacyShell.country === 'Canada', 'empty migrated shells fall back to the old location safely');
      const legacyCanonical = normalizeStructuredLocation({ city: 'Denver', stateCode: 'CO', country: 'United States' });
      assert(legacyCanonical.subdivision === 'Colorado', 'legacy canonical stateCode retains deterministic subdivision normalization');
      const legacyString = getSearchLocation({ searchLocation: 'Denver, CO, USA' });
      assert(legacyString.city === 'Denver' && legacyString.subdivision === 'Colorado' && legacyString.country === 'United States', 'a pre-release string-shaped searchLocation remains readable');
      const canonicalObject = getSearchLocation({ canonicalLocation: { city: 'Toronto', stateCode: 'ON', country: 'Canada' } });
      assert(canonicalObject.city === 'Toronto' && canonicalObject.subdivision === 'Ontario', 'a legacy structured canonicalLocation remains readable');
      const emptyShellWithCanonical = getSearchLocation({
        searchLocation: { city: '', subdivision: '', country: '' },
        canonicalLocation: { city: 'Toronto', stateCode: 'ON', country: 'Canada' },
      });
      assert(emptyShellWithCanonical.city === 'Toronto' && emptyShellWithCanonical.subdivision === 'Ontario' && emptyShellWithCanonical.country === 'Canada', 'an empty structured shell falls through to a populated legacy canonical object');
      return { badSearch, legacyShell, legacyString, canonicalObject, emptyShellWithCanonical };
    },
  },
  {
    name: 'Job Search multi-location getSearchLocations keeps the primary first, dedupes, caps and rejects invalid',
    run: () => {
      const us = { city: 'Denver', subdivision: 'CO', country: 'United States' };
      const ca = { country: 'Canada' };
      assert(MAX_SEARCH_LOCATIONS === Infinity, 'no location cap');
      assert(searchLocationPassKey(us) === 'us' && searchLocationPassKey(ca) === 'ca', 'US and Canada keys');
      assert(searchLocationPassKey({ city: 'Leeds', subdivision: 'West Yorkshire', country: 'United Kingdom' }) === 'leeds-west-yorkshire-united-kingdom', 'other countries slug');
      const legacy = { searchLocation: us };
      const legacyList = getSearchLocations(legacy);
      assert(legacyList.length === 1, 'legacy card is one pass');
      assert(JSON.stringify(legacyList[0]) === JSON.stringify(getSearchLocation(legacy)), 'legacy primary equals getSearchLocation');
      const multi = getSearchLocations({ searchLocation: us, searchLocations: [ca, { country: 'United States' }, ca] });
      assert(multi.length === 2 && multi[0].city === 'Denver' && multi[1].country === 'Canada', 'primary first, same-key and duplicate dropped');
      const reordered = getSearchLocations({ searchLocation: ca, searchLocations: [us, ca] });
      assert(reordered[0].country === 'Canada' && reordered.length === 2, 'primary stays first even when listed later');
      const many = normalizeSearchLocations([
        { country: 'United States' }, { country: 'Canada' }, { country: 'France' }, { country: 'Germany' }, { country: 'Spain' },
        { city: 'Denver', subdivision: 'Ontario', country: 'US' }, { city: 'X' },
      ]);
      assert(many.length === 5
        && many.map(location => location.country).join(',') === 'United States,Canada,France,Germany,Spain',
      'every distinct location kept, order preserved, invalid dropped');
      const dupes = normalizeSearchLocations([{ country: 'France' }, { country: 'Germany' }, { country: 'France' }, { country: 'Spain' }]);
      assert(dupes.map(location => location.country).join(',') === 'France,Germany,Spain', 'duplicates by pass key still removed');
      assert(normalizeSearchLocations([{ city: 'Denver', subdivision: 'Ontario', country: 'US' }, { city: 'X' }]).length === 0, 'conflicts and countryless dropped');
      assert(getSearchLocations({ searchLocations: [ca] }).length === 0, 'invalid primary yields no locations');
      return { multi };
    },
  },
  {
    name: 'Job Search passes: member ids, pass views and patch routing',
    run: () => {
      assert(PASS_ID_SEPARATOR === '#', 'separator');
      assert(passMemberId('card1', 'us', 0) === 'card1' && passMemberId('card1', 'ca', 1) === 'card1#ca', 'member ids');
      const split = splitPassMemberId('card1#ca');
      assert(split.cardId === 'card1' && split.passKey === 'ca', 'split pass id');
      const plain = splitPassMemberId('card1');
      assert(plain.cardId === 'card1' && plain.passKey === null, 'split plain id');
      assert(PASS_STATE_FIELDS.includes('sourceCoverage') && !PASS_STATE_FIELDS.includes('jobPreferences')
        && !PASS_STATE_FIELDS.includes('enabledSourceIds'), 'pass fields exclude shared settings');
      const card = {
        searchLocation: { country: 'United States' },
        searchLocations: [{ country: 'Canada' }],
        jobPreferences: 'engineer',
        sourceCoverage: { indeed: { coverageStartedAt: 1 } },
        canonicalLocation: 'United States',
        queries: { a: 1 },
        passStates: { ca: { sourceCoverage: { indeed: { coverageStartedAt: 9 } } } },
      };
      assert(buildPassMemberData(card, null) === card && buildPassMemberData(card, 'us') === card, 'primary returns same object');
      assert(buildPassMemberData(card, 'zz') === null, 'unknown key is null');
      const view = buildPassMemberData(card, 'ca');
      assert(view.sourceCoverage.indeed.coverageStartedAt === 9, 'pass state used');
      assert(view.canonicalLocation === undefined && view.queries === undefined, 'card values do not leak');
      assert(view.jobPreferences === 'engineer', 'shared settings kept');
      assert(view.searchLocation.country === 'Canada' && view.preferredLocation === 'Canada', 'location swapped');
      assert(!('searchLocations' in view) && !('passStates' in view), 'pass keys removed');
      assert(card.queries.a === 1 && card.searchLocations.length === 1, 'card untouched');
      const noState = buildPassMemberData({ ...card, passStates: undefined }, 'ca');
      assert(noState.sourceCoverage === undefined, 'absent state is undefined');

      const patchIn = { sourceCoverage: { x: 1 }, activeJobPreferences: 'p' };
      assert(passPatchToCardPatch(card, 'us', patchIn) === patchIn, 'primary patch unchanged');
      const before = JSON.stringify(card);
      const out = passPatchToCardPatch(card, 'ca', { queries: { b: 2 }, activeJobPreferences: 'p' });
      assert(out.activeJobPreferences === 'p' && !('queries' in out), 'shared field stays top level');
      assert(out.passStates.ca.queries.b === 2 && out.passStates.ca.sourceCoverage.indeed.coverageStartedAt === 9, 'merged into pass state');
      assert(JSON.stringify(card) === before, 'inputs not mutated');
      assert(out.passStates !== card.passStates, 'new passStates object');

      const passes = listCardPasses(card);
      assert(passes.length === 2 && passes[0].passKey === 'us' && passes[0].index === 0 && passes[0].memberSuffix === ''
        && passes[1].passKey === 'ca' && passes[1].memberSuffix === '#ca', 'listCardPasses');
      assert(listCardPasses({ searchLocation: { country: 'Canada' } }).length === 1, 'legacy is one pass');
      assert(multiLocationSearchCountry({ countryCode: 'US' }) === 'US' && multiLocationSearchCountry({ countryCode: 'CA' }) === 'CA'
        && multiLocationSearchCountry({ countryCode: null }) === null, 'country stamp');
      return { view };
    },
  },
  {
    name: 'Job Search extra-location edit helpers prefill, persist, validate and display',
    run: () => {
      assert(newExtraLocation({ country: 'United States' }).country === 'Canada', 'US primary prefills Canada');
      assert(newExtraLocation({ country: 'Canada' }).country === 'United States', 'Canada primary prefills United States');
      assert(newExtraLocation({ country: 'France' }).country === 'United States' && newExtraLocation({ country: 'Canada' }).city === '', 'other primary prefills US, blank city');
      const persisted = persistableExtraLocations([
        { country: 'Canada' }, { country: 'CA' }, { city: 'Denver', subdivision: 'Ontario', country: 'US' }, { city: 'X' },
      ]);
      assert(persisted.length === 1 && persisted[0].country === 'Canada', 'dedupes, drops conflicts and countryless rows');
      assert(persistableExtraLocations(null).length === 0, 'non-array yields empty list');
      assert(extraLocationsValidationMessage([{ country: 'Canada' }, { city: 'Denver', subdivision: 'Ontario', country: 'US' }])
        === locationValidationMessage({ city: 'Denver', subdivision: 'Ontario', country: 'US' }), 'conflict message reused');
      assert(extraLocationsValidationMessage([{ country: 'Canada' }, { city: 'X' }]) === '', 'blank country row is not a conflict');
      const multi = { searchLocation: { city: 'Denver', subdivision: 'CO', country: 'United States' }, searchLocations: [{ country: 'Canada' }] };
      assert(searchLocationsDisplayText(multi) === 'Denver, Colorado, United States · Canada', 'multi joined with middle dot');
      assert(searchLocationsDisplayText({ searchLocation: multi.searchLocation }) === 'Denver, Colorado, United States', 'single unchanged');
      assert(canAddExtraLocation([{}, {}]) && canAddExtraLocation([{}, {}, {}]) && canAddExtraLocation(new Array(10).fill({})), 'no location cap: add is always available');
      return { persisted };
    },
  },
  {
    name: 'duplicateLocationMessage reports second US/Canada rows and the add default avoids used countries',
    run: () => {
      const us = { country: 'United States' };
      assert(duplicateLocationMessage([us, { country: 'USA' }], 1) === 'United States is already added', 'US alias duplicate reported');
      assert(duplicateLocationMessage([us, { country: 'USA' }], 0) === 'United States is already added', 'reported from the primary too');
      assert(duplicateLocationMessage([{ country: 'Canada' }, { city: 'Toronto', country: 'CA' }], 1) === 'Canada is already added', 'Canada alias duplicate reported');
      assert(duplicateLocationMessage([us, { country: 'Canada' }], 1) === '', 'US + Canada is fine');
      const leeds = { city: 'Leeds', country: 'United Kingdom' };
      assert(duplicateLocationMessage([leeds, { city: 'London', country: 'United Kingdom' }], 1) === '', 'different UK cities are fine');
      assert(duplicateLocationMessage([leeds, { ...leeds }], 1) !== '', 'identical UK locations collide');
      assert(duplicateLocationMessage([{ country: '' }, { country: '' }], 1) === '', 'blank never collides');
      assert(duplicateLocationMessage([{ city: 'Denver', country: '' }, { city: 'Denver', country: '' }], 0) === '', 'incomplete never collides');
      assert(newExtraLocation(us, []).country === 'Canada', 'add picks unused Canada');
      assert(newExtraLocation({ country: 'France' }, [{ country: 'USA' }]).country === 'Canada', 'extras count as used');
      assert(newExtraLocation({ country: 'France' }, [{ country: 'Canada' }]).country === 'United States', 'unused US picked');
      assert(newExtraLocation(us, [{ country: 'Canada' }]).country === '', 'both used gives blank');
    },
  },
  {
    name: 'cardTagsSearchCountry: once a card ever had several locations it keeps tagging after reverting to one; never-converted cards do not',
    run: () => {
      const ca = { city: 'Toronto', subdivision: 'Ontario', country: 'Canada' };
      const extra = [{ country: 'United States' }];
      assert(cardTagsSearchCountry({}, 2) === true, 'several passes always tag');
      assert(cardTagsSearchCountry({ searchLocation: ca }, 1) === false, 'a never-converted single-location card stays untagged');
      assert(cardTagsSearchCountry(null, 1) === false && cardTagsSearchCountry({ legacySearchCountry: null }, 1) === false
        && cardTagsSearchCountry({ legacySearchCountry: undefined }, 1) === false, 'only a recorded string counts');
      for (const recorded of ['CA', 'US', '']) {
        assert(cardTagsSearchCountry({ searchLocation: ca, searchLocations: [], legacySearchCountry: recorded }, 1) === true,
          `reverted card with legacy ${JSON.stringify(recorded)} keeps tagging`);
      }
      // Convert (first extra), then revert: the recorded value survives the revert.
      let data = { searchLocation: ca };
      const recorded = legacyCountryOnConversion(data.searchLocations, extra, ca, data.legacySearchCountry);
      data = { ...data, searchLocations: extra, legacySearchCountry: recorded };
      assert(cardTagsSearchCountry(data, listCardPasses(data).length) === true);
      assert(legacyCountryOnConversion(data.searchLocations, [], ca, data.legacySearchCountry) === null, 'reverting writes nothing');
      data = { ...data, searchLocations: [] };
      assert(listCardPasses(data).length === 1 && cardTagsSearchCountry(data, 1) === true, 'reverted card still tags');
      // Created with several locations from the start: the same setter records on its first edit.
      const fromStart = legacyCountryOnConversion(undefined, extra, ca, undefined);
      assert(fromStart === 'CA' && cardTagsSearchCountry({ searchLocations: [], legacySearchCountry: fromStart }, 1) === true,
        'a card that began multi-location is recorded too, so reverting it still tags');
    },
  },
  {
    name: 'legacyResidenceSnapshotFields only carries residences for cards saved with them (fingerprint bytes stay put)',
    run: () => {
      assert(Object.keys(legacyResidenceSnapshotFields({})).length === 0, 'a card that never had residences adds nothing');
      const out = legacyResidenceSnapshotFields({ remoteResidences: { usa: { city: 'Denver', subdivision: 'CO' } } });
      assert(out.remoteResidences.usa.city === 'Denver' && out.remoteResidences.usa.country === 'United States'
        && out.remoteResidences.canada.countryCode === 'CA', 'legacy residences keep the normalized shape the fingerprint folded in');
      assert(legacyResidenceSnapshotFields({ locationSnapshot: { remoteResidences: {} } }).remoteResidences.usa.country === 'United States',
        'a legacy snapshot without top-level residences still refreshes to the defaults it had');
    },
  },
  {
    name: 'legacyCountryOnConversion records the primary country once, on the first conversion only',
    run: () => {
      const us = { city: 'Denver', subdivision: 'Colorado', country: 'United States' };
      const ca = { city: 'Toronto', subdivision: 'Ontario', country: 'Canada' };
      const uk = { city: 'Leeds', country: 'United Kingdom' };
      const extra = [{ country: 'United States' }];
      assert(legacyCountryOnConversion([], extra, ca, undefined) === 'CA', 'first conversion records CA');
      assert(legacyCountryOnConversion(undefined, extra, us, undefined) === 'US', 'first conversion records US');
      assert(legacyCountryOnConversion([], extra, uk, undefined) === '', 'other country records empty');
      assert(legacyCountryOnConversion([], extra, ca, 'US') === null, 'existing value is never overwritten');
      assert(legacyCountryOnConversion([], extra, ca, '') === null, 'recorded empty value is never overwritten');
      assert(legacyCountryOnConversion(extra, [...extra, { country: 'Canada' }], ca, undefined) === null, 'second edit records nothing');
      assert(legacyCountryOnConversion([], [], ca, undefined) === null, 'no extras records nothing');
      assert(legacyCountryOnConversion(extra, [], ca, 'CA') === null, 'clearing extras never clears the value');
    },
  },
  {
    name: 'Job Search per-location scrape dates group by country with each location\'s own bookmarks',
    run: () => {
      const denver = { city: 'Denver', subdivision: 'Colorado', country: 'United States', countryCode: 'US' };
      const toronto = { city: 'Toronto', subdivision: 'Ontario', country: 'Canada', countryCode: 'CA' };
      const now = Date.UTC(2025, 2, 1, 12);
      const firstDone = Date.UTC(2025, 0, 6, 12);
      const secondDone = Date.UTC(2025, 1, 10, 12);
      const bookmark = completedAt => ({ indeed: { coverageStartedAt: completedAt, completedAt } });
      const run = data => buildLocationScrapeGroups({ data, nodeId: 'n1', enabledSourceIds: ['indeed'], now });
      const torontoKey = searchLocationPassKey(normalizeStructuredLocation(toronto));

      const distinct = run({
        searchLocation: denver,
        searchLocations: [toronto],
        sourceCoverage: bookmark(firstDone),
        passStates: { [torontoKey]: { sourceCoverage: bookmark(secondDone) } },
      });
      assert(distinct.length === 2, 'one group per location');
      assert(distinct[0].heading === 'USA' && distinct[1].heading === 'Canada', 'headings are USA then Canada in card order');
      assert(distinct[0].lastCompletedRunAtText === formatCompletionTimestamp(firstDone), 'first location uses the card bookmark');
      assert(distinct[1].lastCompletedRunAtText === formatCompletionTimestamp(secondDone), 'second location uses its own bookmark');
      assert(distinct[0].lastCompletedRunAtText !== distinct[1].lastCompletedRunAtText, 'last scraped differs per location');
      assert(distinct[0].nextSearchWindowDescription !== distinct[1].nextSearchWindowDescription, 'next scan differs per location');

      const fresh = run({ searchLocation: denver, searchLocations: [toronto], sourceCoverage: bookmark(firstDone) });
      assert(fresh[0].lastCompletedRunAtText === formatCompletionTimestamp(firstDone), 'first location keeps its date');
      assert(!fresh[1].lastCompletedRunAtText, 'a never-scraped second location shows no last-scraped date');
      assert(!fresh[1].catchUpText, 'a never-scraped second location shows no catch-up text');
      assert(fresh[1].nextSearchWindowDescription !== fresh[0].nextSearchWindowDescription, 'new location does not inherit the first location next scan');

      // US and Canada allow one location each per card, so same-country
      // locations only occur for other countries.
      const sameCountry = run({
        searchLocation: { city: 'Leeds', subdivision: 'West Yorkshire', country: 'United Kingdom' },
        searchLocations: [{ city: 'London', subdivision: 'Greater London', country: 'United Kingdom' }],
        sourceCoverage: bookmark(firstDone),
      });
      assert(sameCountry.length === 2, 'two United Kingdom locations give two groups');
      assert(sameCountry[0].heading !== sameCountry[1].heading, 'same-country headings differ');
      assert(sameCountry[0].heading.startsWith('United Kingdom') && sameCountry[1].heading.startsWith('United Kingdom'), 'same-country headings keep the country');
      assert(sameCountry[0].heading.includes('West Yorkshire') && sameCountry[1].heading.includes('Greater London'), 'same-country headings name the subdivision');

      const single = run({ searchLocation: denver, sourceCoverage: bookmark(firstDone) });
      assert(single.length === 1 && single[0].heading === null, 'one location has no heading');
      assert(single[0].lastCompletedRunAtText === formatCompletionTimestamp(firstDone), 'single location last scraped matches the card computation');
      const cardOnly = computeLocationScrapeDates({
        data: { searchLocation: denver, sourceCoverage: bookmark(firstDone) },
        nodeId: 'n1',
        enabledSourceIds: ['indeed'],
        now,
      });
      assert(single[0].nextSearchWindowDescription === cardOnly.nextSearchWindowDescription, 'single location next scan matches the card computation');
    },
  },
  {
    name: 'Source modules in one directory never differ only by case (case-insensitive filesystems)',
    run: () => {
      const collisions = [];
      for (const root of ['apps', 'shared']) {
        findCaseCollidingModules(path.resolve(root), collisions);
      }
      const offending = collisions.flat().map((p) => path.relative(process.cwd(), p));
      assert(collisions.length === 0, `case-colliding module names: ${offending.join(', ')}`);
    },
  },
];
