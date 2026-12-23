import { describe, expect, it } from 'vitest';
import {
  exportUnboundThemeJson, exportTavernThemeJson, parseThemeImportJson, themeLoadsResources,
} from '@core/theme/stThemeImport.js';
import { BUILTIN_THEME_ORDER, BUILTIN_THEMES, resolveThemeTokens } from '@core/theme/tokens.js';
import { parseOpenArchiveBytes } from '@core/archive/openArchive.js';
import { verifyArchive } from '@ui/settings/OpenArchive.js';

describe('Theme import, editing and interoperable export', () => {
  it.each(BUILTIN_THEME_ORDER)('round trips every %s token, including clear and accent contrast', id => {
    const tokens = { ...BUILTIN_THEMES[id], readingFontSizePx: 24, radiusControlPx: 7,
      onAccentPrimary: '#122232', customCss: 'p { color: var(--ub-accent-primary) }' };
    const result = parseThemeImportJson(exportUnboundThemeJson('纸',id,tokens));
    expect(result.presetId).toBe(id);
    expect(resolveThemeTokens(result.presetId!,result.overrides)).toEqual(tokens);
  });

  it('keeps unknown SillyTavern extensions and excludes credentials across a native round trip', () => {
    const source = { name: '陌上', quote_text_color:'#a2d981', custom_css:'/* 原文 */',
      extras:{ custom_flags:[1,'test'], api_key: 'removed' },proxy_password:'removed' };
    const original = parseThemeImportJson(JSON.stringify(source));
    expect(JSON.stringify(original)).not.toContain('removed');
    const updated = { ...resolveThemeTokens('clear',original.overrides), accentPrimary:'#387052' };
    const first = exportUnboundThemeJson('清朗','clear',updated,original.raw);
    const restored = parseThemeImportJson(first);
    const external = JSON.parse(exportTavernThemeJson(updated,restored.raw));
    expect(external).toMatchObject({ quote_text_color:'#387052', custom_css:'/* 原文 */',
      extras:{ custom_flags:[1,'test'] } });
    expect(external.format).toBeUndefined();
    expect(JSON.stringify(external)).not.toContain('removed');
  });

  it('stores unsupported fields without promoting unknown entries to CSS properties', () => {
    const unknown = parseThemeImportJson('{"plugin":true}');
    expect(unknown.raw.plugin).toBe(true);
    expect(unknown.appliedKeys).toEqual([]);
    const input = parseThemeImportJson('{"format":"unbound.theme.v1","overrides":{"themeX":true,"secret":"x"}}');
    expect(input.overrides).not.toHaveProperty('themeX');
    const restored = JSON.parse(exportUnboundThemeJson('纸','paper',BUILTIN_THEMES.paper,input.raw));
    expect(restored.overrides.themeX).toBe(true);
    expect(restored.overrides).not.toHaveProperty('secret');
  });

  it.each([
    '@import "https://fixture.invalid/foreign.css";',
    'a { background:URL(//fixture.invalid/foreign.png) }',
    'a { background: -webkit-image-set("https://fixture.invalid/pixel" 1x) }',
    String.raw`a { background:\75rl(/fetch) }`,
  ])('inactivates external references and preserves original CSS for editing', css => {
    const { overrides } = parseThemeImportJson(JSON.stringify({ custom_css:css }));
    expect(overrides.customCss).toBe(css);
    expect(themeLoadsResources(css)).toBe(true);
  });

  it('allows standard local themes, inline images, and references to local SVG effects', () => {
    expect(themeLoadsResources('p { color: var(--ub-accent-primary); filter: url(#mask); background: url("data:image/png;base64,AA==") }')).toBe(false);
  });
});

describe('Archive import admission before the first private file write', () => {
  function prepare(path: string) {
    const part = parseOpenArchiveBytes(new TextEncoder().encode(JSON.stringify({
      format: 'unbound.archive.v1', cinemaShots: [{id:'shot', filePath:path}],
    })));
    if (part.kind !== 'unbound-archive') throw Error();
    part.attachments.set(path,new Uint8Array([0]));
    return part;
  }
  it.each(['books/novel.txt','cinema/../books/book','cinema/%2e%2e/book','cinema/\\book'])
  ('rejects non-gallery paths (%s)',path => expect(verifyArchive(prepare(path))).toBe(false));
  it('only restores originals declared in the gallery manifest', () => {
    const part = prepare('cinema/s/shot.png');
    expect(verifyArchive(part)).toBe(true);
    part.attachments.set('cinema/s/not-listed.png',new Uint8Array([1]));
    expect(verifyArchive(part)).toBe(false);
  });
});
