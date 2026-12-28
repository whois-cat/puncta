/** Never change the id after the first release: Firefox ties updates and saved notes to it. */
const FIREFOX_ID = 'puncta@whois-cat';
/** The first version that reads data_collection_permissions. */
const MIN_FIREFOX = '140.0';

/** Turns the Chrome manifest into the Firefox one, so both share a version, permissions and CSP. */
export function toFirefoxManifest(chromeManifest) {
  const manifest = {
    ...chromeManifest,
    background: { scripts: [chromeManifest.background.service_worker] },
    optional_permissions: chromeManifest.optional_permissions.filter((name) => name !== 'favicon'),
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: MIN_FIREFOX,
        data_collection_permissions: { required: ['none'] },
      },
    },
  };
  delete manifest.minimum_chrome_version;
  return manifest;
}
