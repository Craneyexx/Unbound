import {
  APPEARANCE_FIELDS,
  commitCastDossier,
  createCastDossier,
  isAppearanceLocked,
  updateCastAppearance,
  type CastAppearanceField,
  type CastDossier,
} from './castDossier.js';
import { assistanceText } from './assistanceText.js';
import type { TheaterSession } from './sessionStore.js';

type Traits = Partial<Record<CastAppearanceField, string>>;

export interface PeopleSuggestion {
  id: string;
  name: string;
  evidence: string;
  castId?: string;
  appearance: Traits;
  locked: CastAppearanceField[];
  /** In-memory evidence only. Only the small dismissal id is persisted. */
  source: { content: string; personVersion?: number; previous?: string };
}

const identity = (name: string) => name.trim().normalize('NFKC').toLowerCase();
const anonymous =
  /^(?:我|你|您|他|她|它|大家|我们|咱们|他们|她们|你们|众人|人群|有人|一人|来人|男人|女人|对方|此人|那人|旁人|自己|玩家|叙事者|旁白|谁|无人|所有人|门外|门口|此时|这时|忽然|随后|突然|然后|接着|与此同时|I|he|she|we|they|you|someone)$/i;
const uncertain =
  /(?:据说|听说|听闻|传言|听人说|也许|仿佛|假如|如果|似乎|可能|并非|并未|没有|不曾|尚未|不再|似的|梦见|想起|提起|提到|回忆|要是|[?？])/;

function cleanName(input: string, known: ReadonlyMap<string, CastDossier | null>) {
  const name = input
    .trim()
    .replace(/^【(.+)】$/u, '$1')
    .trim();
  if (name && known.has(identity(name))) return name;
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}· .’'_-]*$/u.test(name) ||
    !/\p{L}/u.test(name) ||
    anonymous.test(name)
  )
    return '';
  // A loose subject like “门外的两个人” or “小林和小陆” cannot be bound
  // unambiguously. Named subjects are not clipped to a fixed number of letters.
  if (
    /^(?:一位|一个|那个|这个|那位|这位|一群|几位|几名|只见|眼前|身后|但见|突然|假如|如果|随后|听说|大家)|(?:的|以及|或者|和|与|向|让|看见|觉得|好像|说着|问道|正在|可以|准备|打算|将要)|(?:们|并|正|不|没|来|刚|刚刚|也|要|想|又|才|将|里|还|却|已|都|从|就|让|被|在|给|未|是)$/u.test(
      name,
    )
  )
    return '';
  return name;
}

const traitCues: [CastAppearanceField, RegExp][] = [
  [
    'outfit',
    /^(?:身穿着?|穿着|穿上了?|身披|披着|换上了?|换成了?|改穿|衣着(?:是|为)|wore |wears |changed into )/i,
  ],
  ['hair', /^(?:头发|发色|发型|长发|短发)(?:是|为|变成了?|染成了?|换成了?|剪成了?|呈)/],
  ['eyes', /^(?:双眸|眸色|瞳色|眼眸|眼睛|瞳孔)(?:是|为|变成了?|呈|泛着)/],
  ['build', /^(?:身形|体型|身材)(?:是|为|变得)?/],
  ['face', /^(?:面容|脸上|脸颊)(?:是|为|有|多了|留着|带着)/],
  ['props', /^(?:手持|手握|手里拿着|手中握着|背着|携带着?|戴着|戴上了?)/],
];

function trait(clause: string): [CastAppearanceField, string] | null {
  const body = clause.replace(/^的/, '');
  for (const [field, pattern] of traitCues) {
    const cue = body.match(pattern);
    if (!cue) continue;
    const text = body
      .slice(cue[0].length)
      .split(
        /(?:走进|走了进来|走向|走到|站在|推开|推门|来到|出现在|开口|笑道|说道|问道|说[:：])/u,
        1,
      )[0]
      .trim();
    return text && !/[<>"“”「」]|(?:不再|并未|没有|并非|或是|或者)/.test(text)
      ? [field, text]
      : null;
  }
  return null;
}

// The cue splits an explicit sentence subject from evidence. A later bare
// trait may refer to this subject only across adjacent clauses in the same
// sentence. A new person, location or unrelated action breaks that link.
const subjectCue =
  /(?:身穿|穿着|穿上|身披|披着|换上|换成|改穿|的?(?:衣着|头发|发色|发型|长发|短发|双眸|眸色|瞳色|眼眸|眼睛|瞳孔|身形|体型|身材|面容|脸上|脸颊)|手持|手握|手里拿着|手中握着|背着|携带|戴着|戴上|走进|走了进来|走来|走近|推门|登场|进门|现身|来到|站在|出现|开口|说道|问道|答道|喊道|笑道|说[:：]|(?:wore|wears|entered|said|arrived|changed into) )/i;

function evidenceLines(text: string) {
  // Accept a direct self-introduction as a *proposal*. Never infer someone
  // else's arrival or change of clothing from what a character says.
  // Match balanced quote pairs per line so an unclosed quote never swallows
  // the rest of the narrative prose.
  const extractIntro = (_: string, speech: string) => {
    const intro = speech.trim().match(/^(?:我叫|我的名字是|My name is )[^，,。！？.!?\r\n]+/i);
    return '\n' + (intro?.[0] ?? '') + '\n';
  };
  return (
    text
      .replace(/『([^』\r\n]*)』/g, extractIntro)
      .replace(/「([^」\r\n]*)」/g, extractIntro)
      .replace(/“([^”\r\n]*)”/g, extractIntro)
      .replace(/"([^"\r\n]*)"/g, extractIntro)
      .match(/[^。！？.!?;\r\n；]+[。！？.!?]*/gu) ?? []
  );
}

function observations(text: string, known: ReadonlyMap<string, CastDossier | null>) {
  const found: { name: string; evidence: string; changes: Traits }[] = [];
  for (const raw of evidenceLines(text)) {
    const evidence = raw.trim();
    if (uncertain.test(evidence)) continue;
    let subject: (typeof found)[number] | undefined;
    for (const part of evidence.replace(/[。！？.!?]+$/u, '').split(/[,，]/u)) {
      const clause = part.trim();
      const carry = trait(clause);
      if (subject && carry) {
        subject.changes[carry[0]] = carry[1];
        continue;
      }
      subject = undefined;
      const intro = clause.match(
        /^(?:我叫|我的名字是|My name is |(?:他|她|来人|对方)(?:名叫|自称|名为))(.+)$/iu,
      );
      const cue = clause.search(subjectCue);
      const name = cleanName(intro?.[1] ?? (cue > 0 ? clause.slice(0, cue) : ''), known);
      if (!name) continue;
      subject = { name, evidence, changes: {} };
      found.push(subject);
      const change = !intro && trait(clause.slice(cue));
      if (change) subject.changes[change[0]] = change[1];
    }
  }
  return found;
}

// This compact stamp only identifies dismissed hints. Acceptance always
// compares the original strings and re-derives the proposal from the session.
function stamp(text: string) {
  let value = 0;
  for (let i = 0; i < text.length; i++) value = Math.imul(value, 31) + text.charCodeAt(i);
  return (value >>> 0).toString(36);
}

/** Local projection of the latest saved and selected reply. No model call,
 * credential lookup, new dossier or mutation occurs until explicit adoption. */
export function suggestPeople(session: TheaterSession): PeopleSuggestion[] {
  const turn = session.messages[session.messages.length - 1];
  if (
    session.pureTavernMode ||
    session.enableCast === false ||
    turn?.role !== 'assistant' ||
    turn.openingVariables?.[turn.swipeIndex] ||
    (!turn.swipeIndex && /_(?:greeting|opening)$/.test(turn.id))
  )
    return [];
  const names = new Map<string, CastDossier | null>();
  for (const person of session.castDossiers ?? []) {
    for (const label of [person.name, ...person.aliases]) {
      const key = identity(label);
      const previous = names.get(key);
      names.set(key, previous === undefined || previous === person ? person : null);
    }
  }
  const source = assistanceText(turn.content);
  const revision = stamp(turn.content);
  const drafts = new Map<string, PeopleSuggestion>();
  for (const { name, evidence, changes } of observations(source, names)) {
    const key = identity(name);
    const existing = names.get(key);
    if (existing === null || (!existing && key === identity(session.userName))) continue;
    const displayName = existing?.name ?? name;
    if (existing && names.get(identity(displayName)) !== existing) continue;
    const id = JSON.stringify([
      session.id,
      turn.id,
      turn.swipeIndex,
      revision,
      identity(displayName),
    ]);
    let draft = drafts.get(id);
    if (!draft) {
      draft = {
        id,
        name: displayName,
        castId: existing?.id,
        appearance: {},
        locked: [],
        evidence,
        source: {
          content: source,
          personVersion: existing?.updatedAt,
          previous: existing && JSON.stringify(existing.appearance),
        },
      };
      drafts.set(id, draft);
    }
    for (const field of APPEARANCE_FIELDS) {
      const incoming = changes[field];
      if (!incoming) continue;
      if (!draft.evidence.includes(evidence)) draft.evidence += '\n' + evidence;
      if (existing?.appearance[field] === incoming) delete draft.appearance[field];
      else draft.appearance[field] = incoming;
    }
    if (existing)
      draft.locked = APPEARANCE_FIELDS.filter(
        (field) => !!draft.appearance[field] && isAppearanceLocked(existing.appearance, field),
      );
  }
  return Array.from(drafts.values()).filter((p) => !p.castId || Object.keys(p.appearance).length);
}

export function adoptPerson(session: TheaterSession, proposal: PeopleSuggestion): TheaterSession {
  const current = suggestPeople(session).find((p) => p.id === proposal.id);
  if (
    !current ||
    current.castId !== proposal.castId ||
    current.source.content !== proposal.source.content ||
    current.source.personVersion !== proposal.source.personVersion ||
    current.source.previous !== proposal.source.previous ||
    session.ignoredPeople?.includes(proposal.id)
  )
    throw new Error('本幕或人物已改变，请重新核对建议。');
  if (!current.castId) {
    return commitCastDossier(
      session,
      createCastDossier({
        name: current.name,
        appearance: current.appearance,
        origin: 'story',
      }),
    );
  }
  const person = session.castDossiers?.find((p) => p.id === current.castId);
  if (
    !person ||
    !APPEARANCE_FIELDS.some(
      (k) => current.appearance[k] && !isAppearanceLocked(person.appearance, k),
    )
  )
    throw new Error('该人物的相关外貌已锁定，保留原样。');
  return commitCastDossier(session, updateCastAppearance(person, current.appearance));
}
