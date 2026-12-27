/**
 * Shared offline vendor assets injected into isolated `srcDoc` iframes
 * (`TavernExtensionHostPanel`, `TavernScriptHost`, `SandboxedHtmlCard`).
 *
 * Uses Vite `?inline` for FontAwesome 6 woff2 fonts so icons render 100% offline
 * inside opaque-origin (`sandbox="allow-scripts"`) iframes on Windows, Android
 * WebView 91, and iOS 16.6+.
 */

import jquerySource from 'jquery/dist/jquery.min.js?raw';
import lodashSource from 'lodash/lodash.min.js?raw';
import faCssRaw from '@fortawesome/fontawesome-free/css/all.min.css?raw';
import faSolidWoff2 from '@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2?inline';
import faRegularWoff2 from '@fortawesome/fontawesome-free/webfonts/fa-regular-400.woff2?inline';
import faBrandsWoff2 from '@fortawesome/fontawesome-free/webfonts/fa-brands-400.woff2?inline';
import faV4CompatWoff2 from '@fortawesome/fontawesome-free/webfonts/fa-v4compatibility.woff2?inline';

export const JQUERY_RAW = jquerySource;
export const LODASH_RAW = lodashSource;

export const FONTAWESOME_CSS_INLINE = faCssRaw
  .replace(/url\(\.\.\/webfonts\/fa-solid-900\.woff2\)/g, `url(${faSolidWoff2})`)
  .replace(/url\(\.\.\/webfonts\/fa-regular-400\.woff2\)/g, `url(${faRegularWoff2})`)
  .replace(/url\(\.\.\/webfonts\/fa-brands-400\.woff2\)/g, `url(${faBrandsWoff2})`)
  .replace(/url\(\.\.\/webfonts\/fa-v4compatibility\.woff2\)/g, `url(${faV4CompatWoff2})`)
  .replace(/,\s*url\(\.\.\/webfonts\/[^)]+\)\s*format\("truetype"\)/g, '')
  .replace(/url\(\.\.\/webfonts\/[^)]+\)/g, 'none');
