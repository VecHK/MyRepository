import {
  DEFAULT_LISTING_DATA,
  LISTING_DATA_VERSION,
  parseListingAttribute,
  parseListingPreference,
  serializeListingAttribute,
  type ListingData,
} from '../../src/web/views/ListingBar/listing-data'

const sample_listing: ListingData = {
  desc: false,
  sort_by: 'release_date',
  value_table: {},
  client_filter_rules: [],
}

test('parses valid stored listing preferences', () => {
  const raw = JSON.stringify({
    version: LISTING_DATA_VERSION,
    data: sample_listing,
  })

  expect(parseListingPreference(raw)).toEqual(sample_listing)
})

test('falls back to the default listing for invalid storage data', () => {
  expect(parseListingPreference(null)).toEqual(DEFAULT_LISTING_DATA)
  expect(parseListingPreference('{bad json')).toEqual(DEFAULT_LISTING_DATA)
  expect(parseListingPreference(JSON.stringify({
    version: 1,
    data: sample_listing,
  }))).toEqual(DEFAULT_LISTING_DATA)
  expect(parseListingPreference(JSON.stringify({
    version: LISTING_DATA_VERSION - 1,
    data: sample_listing,
  }))).toEqual(DEFAULT_LISTING_DATA)
  expect(parseListingPreference(JSON.stringify({
    version: LISTING_DATA_VERSION,
    data: { desc: 'no' },
  }))).toEqual(DEFAULT_LISTING_DATA)
})

test('parses and serializes listing attributes', () => {
  const raw = serializeListingAttribute(sample_listing)
  expect(parseListingAttribute(raw)).toEqual(sample_listing)
  expect(parseListingAttribute('{bad json')).toEqual(DEFAULT_LISTING_DATA)
  expect(parseListingAttribute(null)).toEqual(DEFAULT_LISTING_DATA)
})
