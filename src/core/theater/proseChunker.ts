/**
 * Pure TypeScript prose semantic chunker for Unbound's "活版台本 · 演说分层" reading view.
 *
 * Non-destructive: NEVER mutates saved message content or triggers any AI request.
 * - Filters out short emphasis quotes inside narrative (e.g. `“无服务”`, `“合闸”`)
 * - Keeps mid-sentence action beats inside one cohesive speech block (Option ①)
 * - Conservatively attributes speakers using known cast dossiers (never guesses listeners)
 * - Assigns deterministic accent slots per speaker name across a session
 *
 * Zero React, DOM, Three.js, or Capacitor imports.
 */

export interface QuoteRange {
  start: number;
  end: number;
  text: string;
}

export interface KnownSpeakerRef {
  name: string;
  id?: string;
  aliases?: readonly string[];
}

export type AnalyzedProseParagraph =
  | { kind: 'scene-divider' }
  | { kind: 'list-or-heading'; text: string; spokenRanges: QuoteRange[] }
  | { kind: 'short-beat'; text: string }
  | { kind: 'narrative'; text: string; spokenRanges: QuoteRange[] }
  | {
      kind: 'speech';
      text: string;
      spokenRanges: QuoteRange[];
      speakerName: string | null;
      castId?: string;
      accentSlot: 0 | 1 | 2 | 3 | 4;
    };

const SCENE_DIVIDER_RE = /^[-—–_=*~·•✦✧◇◈◆❖\s]{3,}$/;
const LIST_OR_HEADING_RE = /^(?:[-*•·▪▸►]\s+|\d{1,3}[.、）)]\s+|#{1,6}\s+|【[^】]{1,24}】[:：])/;
const QUOTE_PAIR_RE = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g;

const SPEECH_CUE_RE =
  /道|说|问|答|喊|叫|嘀咕|低声|轻声|沉声|冷声|笑道|冷笑|苦笑|开口|传音|喃喃|嗓子|声音|语气|哼|骂|嚷|咕哝|回答|接话|插嘴|补充|提醒|解释|回道|叹道|喝道|喝问|反问|追问|应声|应道|说道|问道|念叨|嘟囔|唤道|叫道|嘶声|颤声|沙哑|吐出|挤出|蹦出|抛出|甩出|脱口|低骂|咒骂|插话|打趣|轻笑|嗤笑|低笑|冷哼|呢喃|急促|[:：]/;

const SENTENCE_PUNCT_RE = /[。！？…!?～~]/;

// Pure animal sounds & onomatopoeia (must match the entire inner text, never real lines containing them).
const ANIMAL_OR_ONOMATOPOEIA_RE =
  /^(?:喵|喵呜|呜|汪|嗷|嗷呜|咕|咕噜|叽|喳|叽喳|嘎|咩|哞|嘶|嗡|砰|嘭|啪|咔|哒|咔哒|叮|咚|叮咚|咚咚|哗|哗啦|呼|沙沙|刷|嗖|哐|咣|吱|吱呀|咯吱|扑通|咕咚|咕嘟|哒哒|嗒嗒|滴答|嘀嗒|噗|噗嗤|嗤|啧)+[。！!？?…～~\s]*$/;

// Immediate grammatical attachment suffixes proving the quote sits inline inside a sentence.
const INLINE_SUFFIX_GUARD_RE =
  /^(?:了[一两几半声下句个回遍]|着|过|地[一两声响跳震抖颤落炸拍敲关开推拉轻重闷脆]?|的[一两声字词句样]|一声|两声|几声|字|二字|三字|几字|几个字|一词|之类|之称|之名|之说|似的|一般|般|那样|这样|的(?:声音|声响|轻响|闷响|脆响|字样|匾额|招牌|提示|字眼|称号|名号|说法|念头))/;

// Written / inscribed / printed / displayed / internal-thought lead-ins (even with colon `：`).
const WRITTEN_OR_DISPLAYED_PREFIX_RE =
  /(?:(?:写|记|录|抄|批|题|刻|镌|凿|印|绣|绘|画|署|签|填|登|添|补|划|描|留)(?:下|上|着|出|道|有|入|进|了|完|满|好)?(?:(?:这|那)?(?:[一两二三四五六七八九十几数半满]+)?(?:行|段|句|排|列|页|张|封|条|则|个)?(?:字|小字|大字|批注|记录|条文|铭文|诗句|信|纸条|字条))?|落笔(?:写下|写着|写)?|提笔(?:写下|写着|写)?|批注(?:道|着)?|批示(?:道|着)?|题字|题词|落款|注明|标明|标注|载明|(?:显示|弹出|浮现|显现|映出|亮起|跳出|刷出)(?:出|着|了|过)?(?:一条|一句|一行|一则|一段|几个|数行)?(?:消息|短信|微信|私信|提示|弹窗|公告|通知|字幕|文字|字样|大字|小字|字)?|发来(?:一条|一句)?(?:消息|短信|微信|私信|传书)?|回复(?:了)?(?:一条|一句)?(?:消息|短信|微信|私信)?|暗自?(?:思忖|思量|寻思|心想|默念|腹诽|忖道|暗道)|心中(?:默念|暗道|暗想|想着|浮现|闪过)|心里(?:默念|暗想|想着|闪过)|脑海(?:里|中)?(?:浮现|闪过|回荡))[:：]?\s*$/;

// Explicit vocal reading/speaking verbs override written prefixes (e.g. `轻声念道：“……”`),
// excluding silent internal thoughts (`默念`, `暗念`, `心中`, `心里`, `暗道`, `脑海`).
const VOCAL_READ_ALOUD_RE =
  /(?:念|读|诵|唱|喊|叫|唤|说|问|答|叹|喝|笑|骂|呢喃|喃喃|低声|轻声|沉声|朗声|出声)(?:出|道|着|了|完)?[:：]?\s*$/;
const SILENT_THOUGHT_GUARD_RE = /(?:默念|暗念|心念|暗道|暗想|心中|心里|腹诽|脑海|思忖|思量|寻思)/;

function isVocalReadAloud(before: string): boolean {
  if (SILENT_THOUGHT_GUARD_RE.test(before)) return false;
  return VOCAL_READ_ALOUD_RE.test(before);
}

// Immediate written/document/display classifier nouns right after a closing quote.
const WRITTEN_CLASSIFIER_SUFFIX_RE =
  /^(?:这|那)?(?:[一两二三四五六七八九十几数半满]+)?(?:行|段|句|排|列|页|张|封|条|则|个|枚)?(?:蝇头小字|朱砂小字|朱砂大字|朱字|墨字|金字|血字|古字|篆字|楷字|小字|大字|字样|字迹|字眼|批注|批语|评语|记录|条文|律文|碑文|铭文|匾额|招牌|横批|对联|题字|题词|落款|诗句|词句|告示|公告|通告|布告|纸条|字条|信笺|消息|短信|提示|弹窗|字)/;

// Scene-cut / POV-shift / time-skip paragraph openings invalidate stale previous-paragraph subjects.
const SCENE_TRANSITION_OPENING_RE =
  /^(?:与此同时|同一时间|同一时刻|另一边|另一头|另一侧|另一处|彼时|而在另一|而在[东南西北上下内外前后]|视线转到|镜头一转|话分两头|且说|再说|转眼间|数日后|数月后|数个时辰后|一个时辰后|半个时辰后|几小时后|次日|翌日|第二天|隔日|当晚|入夜后|次日清晨|次日一早)/;

export function isSceneTransitionParagraph(text: string): boolean {
  return SCENE_TRANSITION_OPENING_RE.test(text.trim());
}

// Mid-clause connectors immediately before an unpunctuated short quote (`又“喵”了一声`, `挂着“算学馆”的匾额`).
const MID_CLAUSE_PREFIX_GUARD_RE =
  /(?:又|再|便|就|也|还|忽地|猛地|轻轻|低低|软软|脆生生|闷闷|一声|两声|一个|两个|几个|那句|这句|那个|这个|所谓|名为|叫做|叫作|唤作|写着|刻着|印着|挂着|飘着|响起|发出|传来|弹出|显示|亮起|标着|贴着|吐出个|蹦出个|带着|透着|冒出|刺眼的|清脆的|沉闷的|轻微的|两个字叫|这几个字)\s*$/;

// Tight immediate post-quote reporting clause (avoids matching `声音` across a comma 10+ chars later).
const POST_QUOTE_SPEECH_CUE_RE =
  /^[，,、]?\s*(?:他|她|[\u4e00-\u9fa5]{1,4})?(?:压着嗓子|压低声音|低声|轻声|沉声|冷声|笑着|笑道|冷笑|苦笑|开口|回道|叹道|喝道|反问|追问|问道|说道|答道|喊道|叫道|嘀咕|咕哝|喃喃|补充|提醒|解释|应声|应道|道|说|问|答)/;

// Reject instrumental/prepositional/modifier prefixes outright (e.g. `用肉垫` must NOT become `肉垫`).
const INVALID_SPEAKER_PREFIX_RE =
  /^[用拿以从凭靠借按顺趁连带往沿照因为若虽既或并且反倒才刚已正总常偶渐猛忽微轻缓慢低沉冷一大两三四五六七八九十百千万半全整满浑这那每各]/;

// Reject action verb-object clauses wrongly captured before a speech verb (e.g. `合上簿册`).
const INVALID_SPEAKER_ACTION_RE =
  /^(?:合上|合起|翻开|打开|放下|拿起|收起|摊开|展开|递过|接过|推开|关上|握紧|执起|按住|压住|端起|举起|抽出|拔出|抚过|轻抚|摩挲|蘸了|提笔|落笔|写下|记下|刻下|闭上|睁开|抬起|垂下|侧过|转过|回过|迈出|踏入|走出|退后|上前|俯身|起身|落座)/;

// Reject body parts, clothing, animals, documents, stationery, and objects that can never be a speaking character name.
const INVALID_SPEAKER_BODY_OR_OBJECT_RE =
  /(?:肉垫|前爪|后爪|爪子|尾巴|裤脚|袖口|左袖|右袖|衣袖|衣角|衣摆|裙摆|裙角|肩膀|手腕|手臂|手背|手掌|掌心|指腹|指节|指尖|眉梢|眉眼|眼角|余光|视线|目光|嘴角|唇角|鼻尖|喉结|胸口|脊背|脚边|脚尖|鞋尖|三花|胖三花|花猫|黑猫|白猫|橘猫|小猫|猫咪|小狗|野狗|乌鸦|麻雀|门把|桌角|椅背|屏幕|手机|茶杯|酒杯|木门|窗棂|衣领|发梢|长发|短发|簿册|值守簿|账本|册子|书册|纸条|字条|信纸|信笺|卷宗|玉简|石碑|法典|典籍|毛笔|狼毫|砚台|朱砂|铜铃|纹章|长剑|佩剑|铁剑|茶盏|折扇|团扇|怀表|蜡烛|课本|书包)/;

function isInvalidInferredSpeaker(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (INVALID_SPEAKER_PREFIX_RE.test(s)) return true;
  if (INVALID_SPEAKER_ACTION_RE.test(s)) return true;
  if (INVALID_SPEAKER_BODY_OR_OBJECT_RE.test(s)) return true;
  return false;
}

// Prepositions / listener markers immediately before a name mark the addressee, NOT the speaker.
const LISTENER_PREFIX_RE = /(?:冲|对|向|跟|朝|替|给|望向|看向|盯着|看着|瞅着|看|瞥|扫|望|没看|没有看|看了看|瞥了|盯|告诉|提醒|招呼|拍了拍|拉着|扯住|扶住|和|与|同)\s*(?:你|我|他|她|它|他们|她们|众人)?\s*(?:和|与|跟|及|、)?\s*$/;

const STOP_SPEAKER_NAMES = new Set([
  '他',
  '她',
  '它',
  '你',
  '我',
  '咱们',
  '我们',
  '你们',
  '他们',
  '她们',
  '众人',
  '大家',
  '旁人',
  '有人',
  '那人',
  '这人',
  '对方',
  '此人',
  '来人',
  '声音',
  '嗓音',
  '语气',
  '空气',
  '房间',
  '教室',
  '此时',
  '此刻',
  '忽然',
  '突然',
  '顿时',
  '随即',
  '立刻',
  '马上',
  '门外',
  '窗外',
  '远处',
  '屏幕',
  '手机',
  '背后',
  '身后',
  '身旁',
  '耳边',
  '头顶',
  '空中',
  '心中',
  '心里',
  '脑海',
  '结果',
  '然而',
  '但是',
  '不过',
  '于是',
  '然后',
  '接着',
  '随后',
  '最后',
  '首先',
  '因为',
  '所以',
  '虽然',
  '如果',
  '只是',
  '却是',
  '像是',
  '仿佛',
  '似乎',
  '好像',
  '已经',
  '正在',
  '刚刚',
  '刚才',
  '终于',
  '居然',
  '竟然',
  '仍然',
  '依旧',
  '还是',
  '没有',
  '不是',
  '不要',
  '不能',
  '没有',
  '没人',
  '无人',
  '一言',
  '片刻',
  '半晌',
  '子时',
  '丑时',
  '寅时',
  '卯时',
  '辰时',
  '巳时',
  '午时',
  '未时',
  '申时',
  '酉时',
  '戌时',
  '亥时',
  '一更',
  '二更',
  '三更',
  '四更',
  '五更',
  '清晨',
  '黎明',
  '拂晓',
  '破晓',
  '正午',
  '晌午',
  '午后',
  '傍晚',
  '黄昏',
  '入夜',
  '深夜',
  '午夜',
  '半夜',
  '凌晨',
  '次日',
  '翌日',
  '当晚',
  '今夜',
  '昨夜',
  '明早',
  '须臾',
  '良久',
  '刹那',
  '瞬间',
  '雾气',
  '夜雾',
  '寒风',
  '夜风',
  '微风',
  '细雨',
  '暴雨',
  '大雨',
  '雷声',
  '钟声',
  '灯光',
  '火光',
  '月光',
  '阳光',
  '阴影',
  '脚步',
  '楼道',
  '大门',
  '窗帘',
  '白雾',
  '红光',
  '黑影',
]);

export function computeSpeakerAccentSlot(speakerName: string | null): 0 | 1 | 2 | 3 | 4 {
  if (!speakerName) return 0;
  let hash = 0;
  for (let i = 0; i < speakerName.length; i += 1) {
    hash = (hash * 31 + speakerName.charCodeAt(i)) >>> 0;
  }
  return (hash % 5) as 0 | 1 | 2 | 3 | 4;
}

export function extractSpokenQuoteRanges(text: string): QuoteRange[] {
  const ranges: QuoteRange[] = [];
  QUOTE_PAIR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTE_PAIR_RE.exec(text)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    const inner = raw.slice(1, -1).trim();
    if (!inner) continue;

    const startsParagraph = start === 0 || text.slice(0, start).trim().length === 0;
    const hasSentencePunct = SENTENCE_PUNCT_RE.test(inner);
    const before = text.slice(Math.max(0, start - 24), start);
    const after = text.slice(end, Math.min(text.length, end + 20));
    const hasColonBefore = /[:：]\s*$/.test(before);
    const hasSpeechCue =
      SPEECH_CUE_RE.test(before) || POST_QUOTE_SPEECH_CUE_RE.test(after);

    if (!startsParagraph && !isVocalReadAloud(before)) {
      // 0. Written, inscribed, printed, displayed, or internal-thought quotations are NOT spoken dialogue.
      if (WRITTEN_OR_DISPLAYED_PREFIX_RE.test(before) || WRITTEN_CLASSIFIER_SUFFIX_RE.test(after)) {
        continue;
      }
    }

    if (!startsParagraph && !hasColonBefore) {
      // 1. Pure animal vocalizations / onomatopoeia (`“喵”`, `“砰”`, `“咔哒”`)
      if (ANIMAL_OR_ONOMATOPOEIA_RE.test(inner)) {
        continue;
      }
      // 2. Inline grammatical attachment suffixes (`又“喵”了一声`, `“砰”地一声`, `“天命”二字`, `“算学馆”的匾额`)
      if (INLINE_SUFFIX_GUARD_RE.test(after)) {
        continue;
      }
      // 3. Mid-sentence unpunctuated short quotes after connectors/verbs
      if (inner.length <= 10 && !hasSentencePunct && MID_CLAUSE_PREFIX_GUARD_RE.test(before)) {
        continue;
      }
    }

    // Also filter short bare emphasis quotes without colon, sentence punctuation, or speech cue.
    if (!startsParagraph && !hasColonBefore && inner.length <= 6 && !hasSentencePunct && !hasSpeechCue) {
      continue;
    }

    ranges.push({ start, end, text: raw });
  }
  return ranges;
}

function buildNarrationSegments(text: string, ranges: QuoteRange[]): string[] {
  const segments: string[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) segments.push(text.slice(cursor, r.start));
    cursor = r.end;
  }
  if (cursor < text.length) segments.push(text.slice(cursor));
  return segments;
}

function matchKnownSpeakerInSegment(
  seg: string,
  candidates: ReadonlyArray<{ label: string; canonical: string; id?: string }>,
): { name: string; id?: string } | null {
  for (const cand of candidates) {
    let searchFrom = 0;
    while (searchFrom < seg.length) {
      const idx = seg.indexOf(cand.label, searchFrom);
      if (idx === -1) break;
      const before = seg.slice(Math.max(0, idx - 16), idx);
      if (!LISTENER_PREFIX_RE.test(before)) {
        return { name: cand.canonical, id: cand.id };
      }
      searchFrom = idx + cand.label.length;
    }
  }
  return null;
}

function inferUnknownSpeaker(narrationText: string): string | null {
  // Look for a clean Chinese name (2-4 chars) right before a speech verb / modifier.
  const pattern =
    /([\u4e00-\u9fa5]{2,4})(?:[\u4e00-\u9fa5]{0,8})(?:压着嗓子|压低声音|低声|轻声|沉声|冷声|笑着|笑道|冷笑|苦笑|叹气|叹了口气|叹道|喃喃|开口|问道|说道|回道|喊道|叫道|嘀咕|嘟囔|喝道|反问|追问|接话|插嘴|补充|提醒|解释|应声|传音|道|说|问)/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(narrationText)) !== null) {
    const rawName = m[1];
    const before = narrationText.slice(Math.max(0, m.index - 12), m.index);
    if (LISTENER_PREFIX_RE.test(before)) continue;
    if (isInvalidInferredSpeaker(rawName)) continue;
    // Trim leading stray connector chars if captured
    const name = rawName.replace(/^[的在和与跟对向冲朝被让把却但而也又就只还都便]\s*/, '');
    if (name.length < 2 || name.length > 4) continue;
    if (STOP_SPEAKER_NAMES.has(name) || isInvalidInferredSpeaker(name)) continue;
    if (/(?:的是|了|着|过|的)$/.test(name)) continue;
    if (
      /(?:压低|压着|声音|嗓子|低声|轻声|沉声|冷声|笑着|开口|转身|抬头|低头|伸手|缓缓|慢慢|轻轻|淡淡|冷冷|微笑|皱眉|咬牙|摇头|点头|看着|望向|盯着|嘀咕|嘟囔|叹气|叹了|深吸|连忙|赶紧|立刻|忽然|突然|终于|只好|只能|一边|同时|并且|然后|接着|随即|随后|于是|冲着|对着|语气|神色|眼神|嘴角|脸上|眉头)/.test(
        name,
      )
    ) {
      continue;
    }
    return name;
  }
  return null;
}

function buildCandidateList(
  knownSpeakers: readonly KnownSpeakerRef[],
): Array<{ label: string; canonical: string; id?: string }> {
  const candidates: Array<{ label: string; canonical: string; id?: string }> = [];
  for (const sp of knownSpeakers) {
    const canonical = sp.name.trim();
    if (!canonical || canonical.length < 1) continue;
    candidates.push({ label: canonical, canonical, id: sp.id });
    if (sp.aliases) {
      for (const alias of sp.aliases) {
        const clean = alias.trim();
        if (clean && clean.length >= 2) {
          candidates.push({ label: clean, canonical, id: sp.id });
        }
      }
    }
  }
  candidates.sort((a, b) => b.label.length - a.label.length);
  return candidates;
}

/**
 * Conservatively identifies the single grammatical subject character in a narrative paragraph
 * so an immediately following pronoun-led speech line (`她的声音很轻……`, `他没有看张伟……：“怎么走？”`)
 * inherits the right speaker without guessing in multi-character crowds.
 */
const EXPLICIT_NAMING_RE = /(?:名叫|叫作|名为|叫做|自称)[「“]?([\u4e00-\u9fa5]{2,4})[”」]?/g;
const SELF_CORRECTION_PIVOT_RE =
  /(?:或者说|其实是|实则是|准确地说|更确切地说)[^。！？；]{0,20}?是[「“]?([\u4e00-\u9fa5]{2,4})[”」]?/g;

function extractUniqueParagraphSubjectInternal(
  text: string,
  knownSpeakers: readonly KnownSpeakerRef[],
): { name: string; id?: string } | null {
  if (!text.trim()) return null;
  const candidates = buildCandidateList(knownSpeakers);

  const found = new Map<string, { name: string; id?: string; firstIndex: number; explicitIntro?: boolean }>();
  if (candidates.length > 0) {
    for (const cand of candidates) {
      let searchFrom = 0;
      while (searchFrom < text.length) {
        const idx = text.indexOf(cand.label, searchFrom);
        if (idx === -1) break;
        const before = text.slice(Math.max(0, idx - 16), idx);
        if (!LISTENER_PREFIX_RE.test(before)) {
          const existing = found.get(cand.canonical);
          if (!existing || idx < existing.firstIndex) {
            found.set(cand.canonical, { name: cand.canonical, id: cand.id, firstIndex: idx });
          }
        }
        searchFrom = idx + cand.label.length;
      }
    }
  }

  // Detect explicit mid-sentence self-correction pivots (`或者说，前排这位女生是林小雨`) first:
  // when a narrator explicitly corrects a name in the same paragraph, honor the final pivoted name.
  let pivotedName: { name: string; index: number } | null = null;
  SELF_CORRECTION_PIVOT_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = SELF_CORRECTION_PIVOT_RE.exec(text)) !== null) {
    const raw = (pm[1] ?? '').trim();
    if (raw.length >= 2 && !STOP_SPEAKER_NAMES.has(raw) && !NON_NAME_SUBJECT_FRAGMENTS.has(raw)) {
      pivotedName = { name: raw, index: pm.index };
    }
  }
  if (pivotedName) {
    const matched = candidates.find((c) => c.label === pivotedName!.name || c.canonical === pivotedName!.name);
    return { name: matched?.canonical ?? pivotedName.name, id: matched?.id };
  }

  // Detect explicit character naming (`名叫江艳`) even before the character enters castDossiers.
  EXPLICIT_NAMING_RE.lastIndex = 0;
  let nm: RegExpExecArray | null;
  while ((nm = EXPLICIT_NAMING_RE.exec(text)) !== null) {
    const raw = (nm[1] ?? '').trim();
    if (
      raw.length >= 2 &&
      !STOP_SPEAKER_NAMES.has(raw) &&
      !NON_NAME_SUBJECT_FRAGMENTS.has(raw) &&
      !/[的了着过上下左右前后里外边]/.test(raw)
    ) {
      const matched = candidates.find((c) => c.label === raw || c.canonical === raw);
      const canonical = matched?.canonical ?? raw;
      const existing = found.get(canonical);
      if (!existing) {
        found.set(canonical, { name: canonical, id: matched?.id, firstIndex: nm.index, explicitIntro: true });
      } else {
        existing.explicitIntro = true;
      }
    }
  }

  if (found.size === 1) {
    const only = Array.from(found.values())[0];
    return { name: only.name, id: only.id };
  }
  if (found.size > 1) {
    // Prefer an explicit introduction (`名叫X`) over passive mentions when there is exactly one.
    const intros = Array.from(found.values()).filter((e) => e.explicitIntro);
    if (intros.length === 1) {
      return { name: intros[0].name, id: intros[0].id };
    }
    // Only resolve among multiple subjects when the paragraph opens directly with one character's name
    // as the grammatical subject and no later character name precedes a speaking verb.
    const trimmed = text.trimStart();
    const sorted = Array.from(found.values()).sort((a, b) => a.firstIndex - b.firstIndex);
    const opener = sorted[0];
    if (trimmed.startsWith(opener.name)) {
      const secondSpoken = sorted.slice(1).some((entry) => {
        const after = text.slice(entry.firstIndex + entry.name.length, entry.firstIndex + entry.name.length + 12);
        return SPEECH_CUE_RE.test(after);
      });
      if (!secondSpoken) {
        return { name: opener.name, id: opener.id };
      }
    }
  }

  // Fallback for Turn 0 / newly introduced characters before castDossiers are populated:
  const inferredProp = inferNarrativeSubjectFallback(text);
  if (inferredProp) {
    return { name: inferredProp };
  }
  return null;
}

export function extractUniqueParagraphSubject(
  text: string,
  knownSpeakers: readonly KnownSpeakerRef[],
): { name: string; id?: string } | null {
  return extractUniqueParagraphSubjectInternal(text, knownSpeakers);
}

const UNNAMED_ROLE_DESC_RE =
  /(?:^|[。！？；\s])(前排|后排|身旁|门口|门边|窗边|角落|值班室)?(?:那名|那个|那位|一名|一个|一位|这名|这个|这位|案前|殿内|台下|台上|柜台后)?(?:[^，。！？；：]{0,16}的)?(?:年轻|年长|年迈|中年|高挑|纤细|瘦削|矮胖|英挺|清冷|温婉|面善|冷峻|陌生|熟悉|神秘)?(女祭司|男祭司|祭司|女执事|执事|教习|副院长|院长|堂主|峰主|掌门|宗主|长老|师叔|师伯|师兄|师姐|师弟|师妹|师父|师尊|弟子|学子|女修|男修|修士|道长|道士|真人|仙子|公子|小姐|姑娘|夫人|侍卫|护卫|掌事|管事|将军|统领|女生|男生|女孩|男孩|少女|少年|女人|男人|女子|男子|老人|老者|老太太|老头|大爷|大妈|大叔|阿姨|医生|护士|保安大爷|保安|警员|警察|队长|班长|老师|教授|掌柜|伙计|小二|侍女|丫鬟|司机|服务员)(?=正把|正|已在|已经|已|也没|没有|缓缓|慢慢|轻轻|冷冷|落座|坐在|站在|转|站|坐|看|盯|笑|皱|叹|拿|执|握|伸|按|塞|猫|拍|拉|点|压|低|轻|沉|冷|说|问|开口|抬)/;

const PROPER_NAME_SUBJECT_RE =
  /(?:^|[，。！？；\s])(?:(?:你|我)(?:右边|左边|身旁|身侧|前排|后排|面前|对面|左前方|右前方)的|坐在(?:你|我)[^，。！？；]{0,6}的)?([\u4e00-\u9fa5]{2,3}?)(?:正把|正在|正|已经|也没|没有|也猫|也|刚|便|缓缓|慢慢|轻轻|冷冷|无声地|默默地|滑动|把|滑|停|抬|转|站|坐|看|盯|笑|皱|叹|拿|伸|按|塞|猫|拍|拉|点|压|低|轻|沉|冷|说|问|道|回|喊|叫|嘀咕|嘟囔|接话|接过|起身|转身|抬头|低头|抬起|举起|扶住|攥着|嚼着|晃了|敲了)/g;

const NON_NAME_SUBJECT_FRAGMENTS = new Set([
  '女生',
  '男生',
  '少女',
  '少年',
  '女人',
  '男人',
  '女子',
  '男子',
  '手机',
  '屏幕',
  '灯光',
  '日光',
  '灯管',
  '教室',
  '走廊',
  '窗户',
  '玻璃',
  '门把',
  '木门',
  '课本',
  '课桌',
  '书包',
  '橡皮',
  '作业',
  '声音',
  '话音',
  '电铃',
  '铃声',
  '指针',
  '光线',
  '暮色',
  '夜雾',
  '雨丝',
  '前排',
  '后排',
  '右边',
  '左边',
  '头顶',
  '教学',
  '刚才',
  '此刻',
  '此时',
  '短促',
  '轻微',
  '原本',
  '现在',
  '其实',
  '不过',
  '竟然',
  '居然',
  '似乎',
  '好像',
  '仿佛',
  '手指',
  '指尖',
  '目光',
  '眼神',
  '嘴唇',
  '呼吸',
  '手肘',
  '拇指',
  '手指',
  '双手',
  '两条',
  '一颗',
  '一块',
  '一缕',
  '那个',
  '这个',
  '他们',
  '她们',
  '咱们',
  '我们',
  '你们',
  '开口',
  '低声',
  '轻声',
  '沉声',
  '冷声',
  '起身',
  '转身',
  '抬头',
  '低头',
  '顺势',
  '连忙',
  '缓缓',
  '慢慢',
  '轻轻',
  '淡淡',
  '冷冷',
  '突然',
  '忽然',
  '随即',
  '随后',
  '于是',
  '接着',
  '只是',
  '压低',
  '压着',
  '发烫',
  '笑着',
  '冷笑',
  '苦笑',
  '微微',
  '悄悄',
  '默默',
  '径直',
  '一边',
  '说完',
  '说罢',
  '闻言',
  '顿时',
  '不由',
  '正欲',
  '想要',
  '试图',
  '故意',
  '子时',
  '丑时',
  '寅时',
  '卯时',
  '辰时',
  '巳时',
  '午时',
  '未时',
  '申时',
  '酉时',
  '戌时',
  '亥时',
  '一更',
  '二更',
  '三更',
  '四更',
  '五更',
  '清晨',
  '黎明',
  '拂晓',
  '破晓',
  '正午',
  '晌午',
  '午后',
  '傍晚',
  '黄昏',
  '入夜',
  '深夜',
  '午夜',
  '半夜',
  '凌晨',
  '次日',
  '翌日',
  '当晚',
  '今夜',
  '昨夜',
  '明早',
  '须臾',
  '良久',
  '刹那',
  '瞬间',
  '雾气',
  '寒风',
  '夜风',
  '微风',
  '细雨',
  '暴雨',
  '大雨',
  '雷声',
  '钟声',
  '火光',
  '月光',
  '阳光',
  '阴影',
  '脚步',
  '楼道',
  '大门',
  '窗帘',
  '白雾',
  '红光',
  '黑影',
]);

function inferNarrativeSubjectFallback(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Named character at clause subject position (e.g. `你右边的张伟正把…`, `坐在你左前方的杨间没有接话`)
  PROPER_NAME_SUBJECT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROPER_NAME_SUBJECT_RE.exec(trimmed)) !== null) {
    const raw = m[1];
    const before = trimmed.slice(Math.max(0, m.index - 10), m.index + 1);
    if (LISTENER_PREFIX_RE.test(before)) continue;
    if (isInvalidInferredSpeaker(raw)) continue;
    const cleaned = raw.replace(/^[的在和与跟对向冲朝被让把却但而也又就只还都便他她它你我]/, '');
    if (cleaned.length < 2 || cleaned.length > 3) continue;
    if (
      STOP_SPEAKER_NAMES.has(cleaned) ||
      NON_NAME_SUBJECT_FRAGMENTS.has(cleaned) ||
      isInvalidInferredSpeaker(cleaned)
    ) {
      continue;
    }
    if (/[的了着过上下左右前后里外边]/u.test(cleaned)) continue;
    return cleaned;
  }

  // 2. Concise unnamed scene role (e.g. `前排扎着高马尾的女生转身…` -> `前排女生`, `那一袭雪白法袍的年轻女祭司已在…` -> `女祭司`)
  const roleMatch = UNNAMED_ROLE_DESC_RE.exec(trimmed);
  if (roleMatch) {
    const prefix = roleMatch[1] ?? '';
    const role = roleMatch[2];
    if (prefix && !role.startsWith(prefix)) {
      return `${prefix}${role}`;
    }
    return role;
  }

  return null;
}

const PURE_PUNCT_ONLY_RE = /^[\s。！？!?，,、；;：:…—–～~·•]+$/;
const LEADING_STRAY_PUNCT_RE = /^[，,、；;：:。！？!?]+\s*/;

/**
 * Splits a paragraph into spoken-dialogue-only speech blocks interleaved with clean narrative
 * segments so action walls never trap inside the tinted speech card.
 */
function splitParagraphSpokenOnly(
  rawText: string,
  spokenRanges: QuoteRange[],
  speaker: { name: string | null; castId?: string },
): AnalyzedProseParagraph[] {
  const accentSlot = computeSpeakerAccentSlot(speaker.name);
  const out: AnalyzedProseParagraph[] = [];

  // Group adjacent quotes separated ONLY by whitespace/punctuation (zero narrative prose between them).
  const groups: Array<{ start: number; end: number }> = [];
  for (const r of spokenRanges) {
    const prev = groups[groups.length - 1];
    if (prev) {
      const gap = rawText.slice(prev.end, r.start);
      if (/^[\s，,、；;…—]*$/.test(gap)) {
        prev.end = r.end;
        continue;
      }
    }
    groups.push({ start: r.start, end: r.end });
  }

  let cursor = 0;
  for (const grp of groups) {
    if (grp.start > cursor) {
      const rawNarr = rawText.slice(cursor, grp.start).trim();
      const narr = cursor > 0 ? rawNarr.replace(LEADING_STRAY_PUNCT_RE, '').trim() : rawNarr;
      if (narr && !PURE_PUNCT_ONLY_RE.test(narr)) {
        out.push({
          kind: 'narrative',
          text: narr,
          spokenRanges: [],
        });
      }
    }
    const quoteText = rawText.slice(grp.start, grp.end).trim();
    if (quoteText) {
      out.push({
        kind: 'speech',
        text: quoteText,
        spokenRanges: [{ start: 0, end: quoteText.length, text: quoteText }],
        speakerName: speaker.name,
        castId: speaker.castId,
        accentSlot,
      });
    }
    cursor = grp.end;
  }

  if (cursor < rawText.length) {
    const tail = rawText.slice(cursor).trim().replace(LEADING_STRAY_PUNCT_RE, '').trim();
    if (tail && !PURE_PUNCT_ONLY_RE.test(tail)) {
      out.push({
        kind: 'narrative',
        text: tail,
        spokenRanges: [],
      });
    }
  }

  return out;
}

function findLastSentenceBoundaryBefore(text: string, limit: number): number {
  let boundary = 0;
  for (let i = 0; i < limit; i += 1) {
    const ch = text[i];
    if (ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?') {
      let end = i + 1;
      if (end < limit && (text[end] === '”' || text[end] === '」' || text[end] === '"')) {
        end += 1;
      }
      // Do not split inside an unclosed quote pair
      if (end < limit) {
        boundary = end;
      }
    }
  }
  return boundary;
}

function hasSingularPronoun(text: string): boolean {
  return /(?:他|她)/.test(text);
}

function resolveSpeaker(
  text: string,
  ranges: QuoteRange[],
  knownSpeakers: readonly KnownSpeakerRef[],
): { name: string | null; castId?: string } {
  const narrSegments = buildNarrationSegments(text, ranges);
  if (narrSegments.length === 0) return { name: null };

  // Prefer the lead-in segment before the first quote, or the interjection between first two quotes.
  const lead = ranges[0].start > 0 ? text.slice(0, ranges[0].start) : '';
  const interjection =
    ranges.length >= 2 && ranges[1].start > ranges[0].end
      ? text.slice(ranges[0].end, ranges[1].start)
      : '';
  const tail =
    ranges[ranges.length - 1].end < text.length ? text.slice(ranges[ranges.length - 1].end) : '';

  const orderedSegments = [lead, interjection, tail].filter((s) => s.trim().length > 0);
  const candidates = buildCandidateList(knownSpeakers);

  for (const seg of orderedSegments) {
    if (candidates.length > 0) {
      const hit = matchKnownSpeakerInSegment(seg, candidates);
      if (hit) return { name: hit.name, castId: hit.id };
    }
  }
  for (const seg of orderedSegments) {
    const inferred = inferUnknownSpeaker(seg);
    if (inferred) return { name: inferred };
  }
  return { name: null };
}

/**
 * Splits a paragraph into cohesive presentation chunks (pure display projection — never alters
 * saved prose):
 * - Separates long narrative lead-ins before a speaking sentence so BOTH `张伟……嘀咕：“…”`
 *   and `杨间……吐出两个字：“怎么走？”` render clean speech blocks without swallowing preceding
 *   action narration from another character!
 * - Conservatively inherits a unique grammatical subject for singular pronoun speech lines (`他`/`她`).
 */
export function analyzeProseParagraphChunks(
  rawText: string,
  knownSpeakers: readonly KnownSpeakerRef[] = [],
  prevParagraphSubject: { name: string; id?: string } | null = null,
): AnalyzedProseParagraph[] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return [{ kind: 'narrative', text: rawText, spokenRanges: [] }];
  }
  if (SCENE_DIVIDER_RE.test(trimmed) && /[-—–_=*~·•✦✧◇◈◆❖]/.test(trimmed)) {
    return [{ kind: 'scene-divider' }];
  }
  if (PURE_PUNCT_ONLY_RE.test(trimmed)) {
    return [];
  }

  const spokenRanges = extractSpokenQuoteRanges(rawText);

  if (LIST_OR_HEADING_RE.test(trimmed)) {
    return [{ kind: 'list-or-heading', text: rawText, spokenRanges }];
  }

  const effectivePrevSubject = isSceneTransitionParagraph(rawText)
    ? null
    : prevParagraphSubject;

  if (spokenRanges.length > 0) {
    const first = spokenRanges[0];
    const sentenceStart = findLastSentenceBoundaryBefore(rawText, first.start);
    const leadBeforeSpeech = sentenceStart > 0 ? rawText.slice(0, sentenceStart).trimEnd() : '';
    const speechRegion = sentenceStart > 0 ? rawText.slice(sentenceStart).trimStart() : rawText;
    const regionOffset = sentenceStart > 0 ? rawText.indexOf(speechRegion, sentenceStart) : 0;
    const regionRanges: QuoteRange[] =
      regionOffset > 0
        ? spokenRanges
            .filter((r) => r.start >= regionOffset && r.end <= regionOffset + speechRegion.length)
            .map((r) => ({
              start: r.start - regionOffset,
              end: r.end - regionOffset,
              text: r.text,
            }))
        : spokenRanges;

    let speaker = resolveSpeaker(
      regionRanges.length > 0 ? speechRegion : rawText,
      regionRanges.length > 0 ? regionRanges : spokenRanges,
      knownSpeakers,
    );
    if (!speaker.name) {
      const fullNarr = buildNarrationSegments(rawText, spokenRanges).join(' ');
      if (hasSingularPronoun(fullNarr)) {
        const localSubject =
          (leadBeforeSpeech ? extractUniqueParagraphSubject(leadBeforeSpeech, knownSpeakers) : null) ??
          extractUniqueParagraphSubject(fullNarr, knownSpeakers) ??
          effectivePrevSubject;
        if (localSubject) {
          speaker = { name: localSubject.name, castId: localSubject.id };
        }
      } else {
        const ownSubject = extractUniqueParagraphSubject(
          leadBeforeSpeech || fullNarr,
          knownSpeakers,
        );
        if (ownSubject) {
          speaker = { name: ownSubject.name, castId: ownSubject.id };
        }
      }
    }
    return splitParagraphSpokenOnly(rawText, spokenRanges, speaker);
  }

  if (
    !trimmed.includes('\n') &&
    trimmed.length <= 24 &&
    spokenRanges.length === 0 &&
    !/[“”「」『』"]/.test(trimmed)
  ) {
    return [{ kind: 'short-beat', text: rawText }];
  }

  return [{ kind: 'narrative', text: rawText, spokenRanges }];
}

export function analyzeProseParagraph(
  rawText: string,
  knownSpeakers: readonly KnownSpeakerRef[] = [],
): AnalyzedProseParagraph {
  const chunks = analyzeProseParagraphChunks(rawText, knownSpeakers, null);
  return (
    (chunks.length === 1
      ? chunks[0]
      : chunks.find((c) => c.kind === 'speech') ?? chunks[0]) ?? {
      kind: 'narrative',
      text: rawText,
      spokenRanges: [],
    }
  );
}

export interface StructuredProseItem {
  lead?: string;
  text: string;
  marker?: string;
}

export type StructuredProseBlock =
  | { kind: 'bullet-list'; items: StructuredProseItem[] }
  | { kind: 'ordered-list'; items: StructuredProseItem[] }
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string };

const STRUCTURED_BULLET_RE = /^[-*•·▪▸►]\s+(.+)$/;
const STRUCTURED_ORDERED_RE = /^(\d{1,3}[.、）)])\s+(.+)$/;
const STRUCTURED_HEADING_RE = /^#{1,6}\s+(.+)$/;
const STRUCTURED_LEAD_RE = /^([^：:\n“”「」『』"]{1,28})[：:]\s*(.+)$/;

function normalizeStructuredBreaks(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?p(?:\s[^>]*)?>/gi, '\n\n')
    .replace(/<li(?:\s[^>]*)?>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/?(?:ul|ol)(?:\s[^>]*)?>/gi, '\n')
    // Split rare inline-jammed bullets (e.g. `。 - 大昌市某居民楼：`) that arrived on a single line.
    .replace(/([。！？…!?])\s+[-•]\s+(?=[^：\n]{1,28}[：:])/g, '$1\n- ');
}

function splitStructuredItemLead(text: string): StructuredProseItem {
  const trimmed = text.trim();
  const leadMatch = STRUCTURED_LEAD_RE.exec(trimmed);
  if (leadMatch && leadMatch[2].trim()) {
    return { lead: leadMatch[1].trim(), text: leadMatch[2].trim() };
  }
  return { text: trimmed };
}

/**
 * Parses `<details>` disclosure bodies (e.g. `<summary>背景剧情</summary>`) into clean
 * bullet/ordered lists, headings, and individual paragraphs so single newlines and `- `
 * bullets never collapse into one unreadable wall of text.
 */
export function parseStructuredDetailsBody(raw: string): StructuredProseBlock[] {
  if (!raw || !raw.trim()) return [];
  const normalized = normalizeStructuredBreaks(raw);
  const lines = normalized.split('\n');
  const blocks: StructuredProseBlock[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const bulletMatch = STRUCTURED_BULLET_RE.exec(line);
    if (bulletMatch) {
      const item = splitStructuredItemLead(bulletMatch[1]);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'bullet-list') {
        prev.items.push(item);
      } else {
        blocks.push({ kind: 'bullet-list', items: [item] });
      }
      continue;
    }

    const orderedMatch = STRUCTURED_ORDERED_RE.exec(line);
    if (orderedMatch) {
      const item = { ...splitStructuredItemLead(orderedMatch[2]), marker: orderedMatch[1] };
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === 'ordered-list') {
        prev.items.push(item);
      } else {
        blocks.push({ kind: 'ordered-list', items: [item] });
      }
      continue;
    }

    const headingMatch = STRUCTURED_HEADING_RE.exec(line);
    if (headingMatch) {
      blocks.push({ kind: 'heading', text: headingMatch[1].trim() });
      continue;
    }

    blocks.push({ kind: 'paragraph', text: line });
  }

  return blocks;
}

/**
 * Detects a main-prose paragraph containing single newlines / `<br>` with 2+ list items so
 * `StageText` renders it as semantic `<ul/ol>` items instead of collapsing into one `<p>`.
 */
export function isMultiLineListParagraph(raw: string): boolean {
  if (!raw || (!raw.includes('\n') && !/<br\s*\/?>/i.test(raw))) return false;
  const normalized = normalizeStructuredBreaks(raw);
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  let listLines = 0;
  for (const line of lines) {
    if (STRUCTURED_BULLET_RE.test(line) || STRUCTURED_ORDERED_RE.test(line)) {
      listLines += 1;
    }
  }
  return listLines >= 2;
}
