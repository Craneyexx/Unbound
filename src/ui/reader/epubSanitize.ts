import type { FoliateBook } from 'foliate-js/view.js';

const PASSIVE_CSP = "script-src 'none'; object-src 'none';";
const DANGEROUS_URL_ATTRS = new Set(['href', 'xlink:href', 'src', 'action', 'formaction']);
const STRIPPED_TAGS = ['script', 'iframe', 'object', 'embed', 'applet', 'base'];
const wrappedBooks = new WeakSet<FoliateBook>();

function isDangerousScheme(value: string, tagName: string, attrName: string): boolean {
  const normalized = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (normalized.startsWith('javascript:') || normalized.startsWith('vbscript:')) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    // Allow inline raster/vector images on <img>, block executable HTML/SVG payloads everywhere else.
    if (tagName === 'img' && attrName === 'src' && /^data:image\/(?!svg)/i.test(normalized)) {
      return false;
    }
    return true;
  }
  return false;
}

function stripExecutableInRoot(root: Document | DocumentFragment): void {
  for (const tag of STRIPPED_TAGS) {
    const nodes =
      'getElementsByTagNameNS' in root
        ? Array.from(root.getElementsByTagNameNS('*', tag))
        : Array.from(root.querySelectorAll(tag));
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
    }
  }

  const allElements =
    'getElementsByTagNameNS' in root
      ? Array.from(root.getElementsByTagNameNS('*', '*'))
      : Array.from(root.querySelectorAll('*'));
  for (const el of allElements) {
    const tagLower = el.localName.toLowerCase();
    if (
      tagLower === 'meta' &&
      (el.getAttribute('http-equiv') || '').trim().toLowerCase() === 'refresh'
    ) {
      el.parentNode?.removeChild(el);
      continue;
    }

    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const lower = attr.name.toLowerCase();
      if (lower.startsWith('on') || lower === 'srcdoc') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (DANGEROUS_URL_ATTRS.has(lower) && isDangerousScheme(attr.value, tagLower, lower)) {
        el.removeAttribute(attr.name);
      }
    }

    if (tagLower === 'template' && 'content' in el) {
      stripExecutableInRoot((el as HTMLTemplateElement).content);
    }
  }
}

function stripExecutableNodes(doc: Document): void {
  stripExecutableInRoot(doc);
}

function injectPassiveCsp(doc: Document): void {
  const root = doc.documentElement;
  if (!root) return;
  const ns = root.namespaceURI;
  let head: Element | null = doc.head || doc.getElementsByTagNameNS('*', 'head')[0] || null;
  if (!head) {
    head = ns ? doc.createElementNS(ns, 'head') : doc.createElement('head');
    root.insertBefore(head, root.firstChild);
  }
  const meta = ns ? doc.createElementNS(ns, 'meta') : doc.createElement('meta');
  meta.setAttribute('http-equiv', 'Content-Security-Policy');
  meta.setAttribute('content', PASSIVE_CSP);
  head.insertBefore(meta, head.firstChild);
}

/**
 * Sanitizes an EPUB section HTML/XHTML string into a passive document that preserves
 * author CSS stylesheets, embedded images/fonts, and internal links while preventing
 * author scripts, inline event handlers, and javascript: links from executing.
 */
export function makePassiveEpubDocument(
  rawMarkup: string,
  contentType = 'application/xhtml+xml',
): { markup: string; mimeType: string } {
  const parser = new DOMParser();
  const wantsXml = /xml/i.test(contentType);

  if (wantsXml) {
    const xmlDoc = parser.parseFromString(rawMarkup, 'application/xhtml+xml');
    const parseError = xmlDoc.getElementsByTagNameNS('*', 'parsererror')[0];
    if (!parseError && xmlDoc.documentElement) {
      stripExecutableNodes(xmlDoc);
      injectPassiveCsp(xmlDoc);
      return {
        markup: new XMLSerializer().serializeToString(xmlDoc),
        mimeType: 'application/xhtml+xml;charset=utf-8',
      };
    }
  }

  const htmlDoc = parser.parseFromString(rawMarkup, 'text/html');
  stripExecutableNodes(htmlDoc);
  injectPassiveCsp(htmlDoc);
  return {
    markup: `<!DOCTYPE html>\n${htmlDoc.documentElement.outerHTML}`,
    mimeType: 'text/html;charset=utf-8',
  };
}

/**
 * Wraps every spine section of a foliate-js book so both continuous receipt iframes
 * and paginated foliate-view frames always load passive, script-free Blob documents.
 */
export function wrapFoliateBookPassive(book: FoliateBook): FoliateBook {
  if (wrappedBooks.has(book)) return book;
  wrappedBooks.add(book);

  const createdUrls = new Set<string>();
  const sections = book.sections ?? [];

  for (const sec of sections) {
    if (!sec?.load) continue;
    const origLoad = sec.load.bind(sec);
    const origUnload = sec.unload?.bind(sec);
    let passiveUrl: string | null = null;
    let inFlight: Promise<string> | null = null;

    sec.load = () => {
      if (passiveUrl) return Promise.resolve(passiveUrl);
      if (inFlight) return inFlight;

      inFlight = (async () => {
        const rawUrl = await origLoad();
        if (!rawUrl) return rawUrl;
        try {
          const resp = await fetch(rawUrl);
          const rawText = await resp.text();
          const { markup, mimeType } = makePassiveEpubDocument(
            rawText,
            resp.headers.get('content-type') || 'application/xhtml+xml',
          );
          const nextUrl = URL.createObjectURL(new Blob([markup], { type: mimeType }));
          passiveUrl = nextUrl;
          createdUrls.add(nextUrl);
          return nextUrl;
        } finally {
          inFlight = null;
        }
      })();

      return inFlight;
    };

    sec.unload = () => {
      if (passiveUrl) {
        URL.revokeObjectURL(passiveUrl);
        createdUrls.delete(passiveUrl);
        passiveUrl = null;
      }
      origUnload?.();
    };
  }

  const origDestroy = book.destroy?.bind(book);
  book.destroy = () => {
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
    createdUrls.clear();
    origDestroy?.();
  };

  return book;
}
