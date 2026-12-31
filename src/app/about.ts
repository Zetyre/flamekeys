/** What the About window says. If you publish a changed version, point SOURCE_URL to your own source: the licence asks for it. */
import code from '../../LICENSE?raw';

export const SOURCE_URL = 'https://github.com/Zetyre/flamekeys';
export const VERSION: string = __APP_VERSION__;
export const LICENCE_TEXT: string = code;
/** The licences of the packages inside the built file, read from node_modules at build time. */
export const THIRD_PARTY: { name: string; text: string }[] = __THIRD_PARTY__;
