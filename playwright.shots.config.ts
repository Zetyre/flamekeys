import base from './playwright.config';

/** `npm run shots`: only the test that makes the guide's screenshots. */
export default { ...base, grep: /@shots/, grepInvert: undefined };
