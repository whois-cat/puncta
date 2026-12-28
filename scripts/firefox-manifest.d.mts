type ChromeManifest = typeof import('../public/manifest.json');

export function toFirefoxManifest(
  chromeManifest: ChromeManifest
): Omit<ChromeManifest, 'background' | 'minimum_chrome_version'> & {
  background: { scripts: string[] };
  browser_specific_settings: {
    gecko: {
      id: string;
      strict_min_version: string;
      data_collection_permissions: { required: string[] };
    };
  };
};
