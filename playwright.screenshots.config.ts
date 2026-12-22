import base from './playwright.config.ts';

export default { ...base, testIgnore: [], testMatch: 'screenshots.spec.ts' };
