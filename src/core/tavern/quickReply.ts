import { stripConnectionCredentials } from './sanitize.js';

/**
 * SillyTavern Quick Reply v2 compatible set & item model.
 * Permissively parses ST Quick Reply JSON files while preserving unknown fields verbatim.
 */

export interface QuickReplyItem {
  id: string;
  label: string;
  message: string;
  title?: string;
  showLabel?: boolean;
  raw: Record<string, unknown>;
}

export interface QuickReplySet {
  id: string;
  name: string;
  enabled: boolean;
  items: QuickReplyItem[];
  raw: Record<string, unknown>;
  updatedAt: number;
}

export function parseQuickReplySetJson(
  rawJson: string,
  fallbackName = '导入的快捷回复集',
): QuickReplySet {
  const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '')) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('快捷回复 JSON 格式无效。');
  }

  const sanitized = stripConnectionCredentials(parsed).value;

  let rawRoot: Record<string, unknown>;
  let rawItems: unknown[];

  if (Array.isArray(sanitized)) {
    rawRoot = { name: fallbackName, qrList: sanitized };
    rawItems = sanitized;
  } else {
    rawRoot = sanitized as Record<string, unknown>;
    if (Array.isArray(rawRoot.qrList)) {
      rawItems = rawRoot.qrList;
    } else if (Array.isArray(rawRoot.items)) {
      rawItems = rawRoot.items;
    } else if (Array.isArray(rawRoot.quickReplySlots)) {
      rawItems = rawRoot.quickReplySlots;
    } else if (
      typeof rawRoot.label === 'string' ||
      typeof rawRoot.message === 'string' ||
      typeof rawRoot.content === 'string' ||
      typeof rawRoot.mes === 'string'
    ) {
      rawItems = [rawRoot];
      // This object describes the reply itself, including its extensions.
      // Do not retain a second, stale copy of its draft on the set.
      rawRoot = { name: rawRoot.name ?? fallbackName, qrList: rawItems };
    } else {
      rawItems = [];
    }
  }

  const name = (typeof rawRoot.name === 'string' && rawRoot.name.trim()) || fallbackName;

  const items: QuickReplyItem[] = rawItems
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((item, idx) => {
      const label =
        (typeof item.label === 'string' && item.label.trim()) ||
        (typeof item.title === 'string' && item.title.trim()) ||
        `快捷指令 #${idx + 1}`;
      const message =
        typeof item.message === 'string'
          ? item.message
          : typeof item.content === 'string'
            ? item.content
            : typeof item.mes === 'string'
              ? item.mes
              : '';
      return {
        id: String(item.id ?? `qr_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`),
        label,
        message,
        title: typeof item.title === 'string' ? item.title : undefined,
        showLabel: item.showLabel !== false && item.enabled !== false && item.isHidden !== true,
        raw: item,
      };
    })
    .filter((item) => item.message.trim().length > 0 || item.label.length > 0);

  return {
    id: `qrset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    enabled: (rawRoot.enabled ?? rawRoot.quickReplyEnabled) !== false,
    items,
    raw: rawRoot,
    updatedAt: Date.now(),
  };
}

function currentQuickReplyFields(set: QuickReplySet) {
  const qrList = set.items.map((item) => ({
    ...item.raw,
    id: item.raw.id ?? item.id,
    label: item.label,
    title: item.title ?? '',
    showLabel: item.showLabel !== false,
    message: item.message,
    ...('content' in item.raw ? { content: item.message } : {}),
    ...('mes' in item.raw ? { mes: item.message } : {}),
    ...('enabled' in item.raw ? { enabled: item.showLabel !== false } : {}),
    ...('isHidden' in item.raw ? { isHidden: item.showLabel === false } : {}),
  }));
  const root = { ...set.raw };
  if (
    !Array.isArray(root.qrList) &&
    !Array.isArray(root.items) &&
    ('message' in root || 'content' in root || 'label' in root)
  ) {
    for (const key of ['message', 'content', 'mes', 'label', 'title', 'showLabel'])
      delete root[key];
  }
  // Legacy files use a separate array and mes rather than message. Keep both
  // views in sync even after reordering or deleting a reply. Nothing executes.
  if (Array.isArray(root.quickReplySlots)) {
    root.quickReplyEnabled = set.enabled;
    root.numberOfSlots = set.items.length;
    root.quickReplySlots = qrList.map((item) => ({
      ...item,
      mes: item.message,
      enabled: item.showLabel,
    }));
  }
  const value = {
    ...root,
    version: set.raw.version ?? 2,
    name: set.name,
    enabled: set.enabled,
    qrList,
    ...(Array.isArray(set.raw.items) ? { items: qrList } : {}),
  };
  return stripConnectionCredentials(value).value;
}

export function serializeQuickReplySetJson(set: QuickReplySet): string {
  return JSON.stringify(currentQuickReplyFields(set), null, 2);
}

export function currentQuickReplySet(set: QuickReplySet): QuickReplySet {
  const raw = currentQuickReplyFields(set);
  return { ...set, raw, items: set.items.map((item, i) => ({ ...item, raw: raw.qrList[i] })) };
}

/** Recover untouched sets imported before quickReplySlots was recognized. */
export function recoverLegacyReplies(set: QuickReplySet): QuickReplySet {
  if (
    set.items.length ||
    !Array.isArray(set.raw?.quickReplySlots) ||
    Array.isArray(set.raw.qrList) ||
    Array.isArray(set.raw.items)
  )
    return set;
  const decoded = parseQuickReplySetJson(JSON.stringify(set.raw), set.name);
  return { ...set, enabled: set.enabled && decoded.enabled, items: decoded.items };
}
