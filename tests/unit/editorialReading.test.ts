import { describe, expect, it } from 'vitest';
import {
  analyzeProseParagraph,
  analyzeProseParagraphChunks,
  computeSpeakerAccentSlot,
  extractSpokenQuoteRanges,
  extractUniqueParagraphSubject,
  isMultiLineListParagraph,
  isSceneTransitionParagraph,
  parseStructuredDetailsBody,
} from '@core/theater/proseChunker.js';
import { buildSpeakerAttributionMessages } from '@core/theater/speakerAttribution.js';
import { buildUnifiedPostTurnMessages } from '@core/theater/postTurnAnalyzer.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import {
  classifyProseParagraph,
  DEFAULT_THEATER_TYPOGRAPHY_PREFS,
  normalizeTheaterTypographyPrefs,
  resolveStoryWorldPalette,
  resolveTheaterFontFamily,
} from '@core/theater/storyVisualTheme.js';

describe('Editorial reading typography & script-block chunker', () => {
  it('classifies scene dividers, lists, dialogue leads, short beats, and narrative paragraphs accurately', () => {
    expect(classifyProseParagraph('---')).toBe('scene-divider');
    expect(classifyProseParagraph('*** ***')).toBe('scene-divider');
    expect(classifyProseParagraph('· · ·')).toBe('scene-divider');
    expect(classifyProseParagraph('- 【七中教务处】：电表指针不动')).toBe('list-or-heading');
    expect(classifyProseParagraph('1. 推开后门')).toBe('list-or-heading');
    expect(classifyProseParagraph('【背景】：夜雾贴上四楼')).toBe('list-or-heading');
    expect(classifyProseParagraph('“月。”杨间压着嗓子，“别去开门。”')).toBe('dialogue-lead');
    expect(classifyProseParagraph('「先看窗外。」')).toBe('dialogue-lead');
    expect(classifyProseParagraph('没人接他的茬。')).toBe('short-beat');
    expect(
      classifyProseParagraph(
        '杨间已经无声地把桌面上的语文课本合上，动作又轻又慢。他伸手去拿扣在桌上的手机，指腹按亮侧键。',
      ),
    ).toBe('narrative');
  });

  it('normalizes theater typography preferences safely, migrates legacy stage -> script, and resolves fonts', () => {
    expect(normalizeTheaterTypographyPrefs(null)).toEqual(DEFAULT_THEATER_TYPOGRAPHY_PREFS);
    expect(DEFAULT_THEATER_TYPOGRAPHY_PREFS.dialogueStyle).toBe('script');
    expect(
      normalizeTheaterTypographyPrefs({
        fontSizePx: 25,
        firstLineIndent: false,
        justifyProse: true,
        paperSheet: false,
        dialogueStyle: 'stage',
        fontPreset: 'fangsong',
      }),
    ).toEqual({
      fontSizePx: 22,
      firstLineIndent: false,
      justifyProse: true,
      paperSheet: false,
      dialogueStyle: 'script',
      fontPreset: 'fangsong',
      aiSpeakerAttribution: true,
    });
    expect(
      normalizeTheaterTypographyPrefs({
        fontSizePx: 12,
        dialogueStyle: 'invalid',
        fontPreset: 'unknown',
      }).fontSizePx,
    ).toBe(15);

    expect(resolveTheaterFontFamily('serif', '"MySerif"')).toBe('"MySerif"');
    expect(resolveTheaterFontFamily('fangsong', '"MySerif"')).toContain('FangSong');
    expect(resolveTheaterFontFamily('sans', '"MySerif"', '"MySans"')).toBe('"MySans"');

    const mysteryLight = resolveStoryWorldPalette('mystery', false, '神秘复苏');
    expect(mysteryLight?.surfaceBg).toBe('#FAFBF8');
  });

  it('filters short emphasis quotes like “无服务” inside narrative without falsely creating speech blocks', () => {
    const longNarr =
      '杨间已经无声地把桌面上的语文课本合上，动作又轻又慢。屏幕右上角，原本还剩几格的信号条此刻彻底空了，变成一个刺眼的“无服务”。他手指向上一滑，最新回复时间戳依旧停留在三分钟前。';
    expect(extractSpokenQuoteRanges(longNarr)).toEqual([]);
    const analyzed = analyzeProseParagraph(longNarr, [{ name: '杨间' }]);
    expect(analyzed.kind).toBe('narrative');
  });

  it('splits spoken dialogue ONLY out of action beats and avoids misattributing listeners', () => {
    const cast = [{ name: '杨间', id: 'c1' }, { name: '张伟', id: 'c2' }];

    const yangLine = '“月。”杨间压着嗓子，声音在闷响的间隙里显得格外清楚，“别去开门。你看窗户外面。”';
    const r1Chunks = analyzeProseParagraphChunks(yangLine, cast, null);
    expect(r1Chunks.map((c) => c.kind)).toEqual(['speech', 'narrative', 'speech']);
    if (r1Chunks[0].kind === 'speech' && r1Chunks[2].kind === 'speech') {
      expect(r1Chunks[0].text).toBe('“月。”');
      expect(r1Chunks[0].speakerName).toBe('杨间');
      expect(r1Chunks[0].castId).toBe('c1');
      expect(r1Chunks[2].text).toBe('“别去开门。你看窗户外面。”');
      expect(r1Chunks[2].speakerName).toBe('杨间');
      expect(r1Chunks[2].accentSlot).toBe(computeSpeakerAccentSlot('杨间'));
    }

    // Listener exclusion: `冲你和杨间嘀咕` must NOT attribute the speech to 杨间!
    const listenerLine =
      '张伟压低声音冲你和杨间嘀咕：“卧槽，真没人？是不是有人蹲在门底下敲的？”';
    const r2 = analyzeProseParagraph(listenerLine, cast);
    expect(r2.kind).toBe('speech');
    if (r2.kind === 'speech') {
      expect(r2.text).toBe('“卧槽，真没人？是不是有人蹲在门底下敲的？”');
      expect(r2.speakerName).toBe('张伟');
    }

    // Fragment with only listener (`冲你和杨间`) stays cleanly anonymous instead of hallucinating 杨间
    const fragLine =
      '沿，压低声音冲你和杨间嘀咕：“卧槽，真没人？是不是有人蹲在门底下敲的？故意恶作剧吓唬咱们班呢吧？”';
    const r3 = analyzeProseParagraph(fragLine, cast);
    expect(r3.kind).toBe('speech');
    if (r3.kind === 'speech') {
      expect(r3.speakerName).toBeNull();
    }

    // Pure dialogue line stays anonymous gracefully
    const anonLine = '“全凭华莲师叔查验，试样都在丙字室案上备着了。”';
    const r4 = analyzeProseParagraph(anonLine, cast);
    expect(r4.kind).toBe('speech');
    if (r4.kind === 'speech') {
      expect(r4.speakerName).toBeNull();
    }
  });

  it('splits spoken dialogue only, rejects sound/label quotes, and detects speakers at 0ms even with empty cast', () => {
    const cast = [
      { name: '王珊珊', id: 'c_wss' },
      { name: '张伟', id: 'c_zw' },
      { name: '杨间', id: 'c_yj' },
    ];

    // Negative cases: sound effects / signage / labels must NEVER become speech blocks
    for (const neg of [
      '后排那扇木门的门把手，在没人拧动的情况下，极其轻微地往下压了一毫米，发出“咔哒”一声脆响。',
      '所有开关都稳稳地推在“合闸”的位置上。',
      '名为“敲门鬼”的音频帖下方，最新一条回复停留在三分钟前。',
    ]) {
      const chunks = analyzeProseParagraphChunks(neg, cast, null);
      expect(chunks.every((c) => c.kind !== 'speech')).toBe(true);
    }

    // User screenshot #1: action narration strictly OUTSIDE speech block
    const shot1 =
      '张伟原本还想嘴贫两句，这会儿脸上的那点散漫笑意彻底挂不住了。他把手机往校服兜里一塞，屁股往前一滑，整个人紧贴在你的课桌侧沿，压低声音冲你和杨间嘀咕：“卧槽，真没人？是不是有人蹲在门底下敲的？故意恶作剧吓唬咱们班呢吧？”';
    const c1 = analyzeProseParagraphChunks(shot1, cast, null);
    expect(c1.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (c1[1].kind === 'speech') {
      expect(c1[1].text.startsWith('“')).toBe(true);
      expect(c1[1].speakerName).toBe('张伟');
      expect(c1[1].castId).toBe('c_zw');
    }

    // User screenshot #2: 王珊珊 & 张伟 action beats cleanly outside spoken dialogue
    const shot2 =
      '王珊珊已经站了起来，书包还没顾上拿，一只手轻轻扶住你的椅背，借着微弱的雾光看着你，嘴唇抿得紧紧的，似乎在等你开口拿个主意。张伟也猫着腰凑过来，双手撑着你的桌角，眼睛瞪得溜圆，呼吸比平时急促了不少：“月，杨间，这门好像要自己开了啊……咱们是帮前面那帮人顶门，还是趁现在从前门溜？”';
    const c2 = analyzeProseParagraphChunks(shot2, cast, null);
    expect(c2.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (c2[0].kind === 'narrative') {
      expect(c2[0].text).toContain('王珊珊');
      expect(c2[0].text).toContain('张伟');
    }
    if (c2[1].kind === 'speech') {
      expect(c2[1].speakerName).toBe('张伟');
    }

    // User screenshot #3: 杨间 short colon-cued dialogue (`吐出两个字：“怎么走？”`)
    const shot3 =
      '杨间已经把手机塞回校服兜里，双手按着桌沿微微起身，膝盖顶在椅子边缘，整个人随时准备发力。他没有看张伟，只是盯着后门微微颤动的门把手，又偏头瞥了你一眼，语速很快地吐出两个字：“怎么走？”';
    const c3 = analyzeProseParagraphChunks(shot3, cast, null);
    expect(c3.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (c3[1].kind === 'speech') {
      expect(c3[1].text).toBe('“怎么走？”');
      expect(c3[1].speakerName).toBe('杨间');
      expect(c3[1].castId).toBe('c_yj');
    }

    // Cross-paragraph pronoun inheritance with spoken-only splitting
    const prevPara =
      '王珊珊捏着自动铅笔的手指陡然收紧，指节泛出一点浅白。她没有像前排几个女生那样压低声音尖叫，只是往你这边挪了半个椅子。';
    const prevSubj = extractUniqueParagraphSubject(prevPara, cast);
    expect(prevSubj?.name).toBe('王珊珊');
    const c4 = analyzeProseParagraphChunks(
      '“门外……没有人。”她的声音很轻，尾音里带了一点细微的发紧，“手机光照过去，玻璃外面什么都没有，可门一直在响。”',
      cast,
      prevSubj,
    );
    expect(c4.map((c) => c.kind)).toEqual(['speech', 'narrative', 'speech']);
    if (c4[0].kind === 'speech' && c4[2].kind === 'speech') {
      expect(c4[0].speakerName).toBe('王珊珊');
      expect(c4[2].speakerName).toBe('王珊珊');
    }

    // EMPTY castDossiers (Turn 0): Screenshot 4 paragraphs MUST still attribute 张伟, 杨间, 前排女生!
    const zhangPre = extractUniqueParagraphSubject(
      '你右边的张伟正把两条腿架在桌肚横杠上，嘴里嚼着口香糖，发出轻微的吧唧声。',
      [],
    );
    expect(zhangPre?.name).toBe('张伟');
    const zhangSpeech = analyzeProseParagraphChunks(
      '他把手里发烫的智能手机往你这边偏了偏，屏幕上停着游戏结算界面，手肘顺势撞了撞你的胳膊：“喂，月，今晚老班好像去开会了，晚自习第一节后点完名，要不要去网吧包个前半夜？我请客。”',
      [],
      zhangPre,
    );
    expect(zhangSpeech.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (zhangSpeech[1].kind === 'speech') {
      expect(zhangSpeech[1].speakerName).toBe('张伟');
    }

    const yangPre = extractUniqueParagraphSubject(
      '杨间滑动屏幕的手指停住了。他抬起头，先看了一眼头顶的灯管，又转脸望向窗外。',
      [],
    );
    expect(yangPre?.name).toBe('杨间');
    const yangSpeech = analyzeProseParagraphChunks(
      '他转过身，手肘搭在你的课桌边缘，开口说道：“刚才灯闪的时候，你们听见走廊外面有脚步声没？”',
      [],
      yangPre,
    );
    expect(yangSpeech.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (yangSpeech[1].kind === 'speech') {
      expect(yangSpeech[1].speakerName).toBe('杨间');
    }

    const girlChunks = analyzeProseParagraphChunks(
      '前排扎着高马尾的女生转身，将一块擦去一角的白色橡皮轻轻放在你的桌角，指尖在桌面上点了一下：“月，刚才的橡皮谢谢啦，字写得真好看。”说完，她把垂落的一缕头发别到耳后，转回身继续翻开面前的模拟卷。',
      [],
      null,
    );
    expect(girlChunks.map((c) => c.kind)).toEqual(['narrative', 'speech', 'narrative']);
    if (girlChunks[1].kind === 'speech') {
      expect(girlChunks[1].text).toBe('“月，刚才的橡皮谢谢啦，字写得真好看。”');
      expect(girlChunks[1].speakerName).toBe('前排女生');
    }
  });

  it('parses structured <details> bodies into separated bullet items, bold leads, ordered lists & detects multi-line prose lists', () => {
    const rawBg = [
      '- 大昌市第七中学门卫室与北侧院墙：夜班保安老周回到门卫室，倒了杯浓茶。',
      '- 大昌市某居民楼：王珊珊刚合上最后一张理综模拟卷，台灯忽然暗了一下。',
      '- 本地灵异论坛：那篇帖子依旧挂在首页。',
    ].join('\n');
    const blocks = parseStructuredDetailsBody(rawBg);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('bullet-list');
    if (blocks[0].kind === 'bullet-list') {
      expect(blocks[0].items).toHaveLength(3);
      expect(blocks[0].items[0].lead).toBe('大昌市第七中学门卫室与北侧院墙');
      expect(blocks[0].items[0].text).toContain('夜班保安老周');
      expect(blocks[0].items[1].lead).toBe('大昌市某居民楼');
      expect(blocks[0].items[2].lead).toBe('本地灵异论坛');
    }

    // Inline-jammed bullets (user screenshot case where single newlines collapsed with `。 - `)
    const jammed =
      '- 大昌市第七中学门卫室：老周锁死门窗。 - 大昌市某居民楼：王珊珊拉上窗帘。 - 本地灵异论坛：帖子还在闪烁。';
    const jammedBlocks = parseStructuredDetailsBody(jammed);
    expect(jammedBlocks).toHaveLength(1);
    if (jammedBlocks[0].kind === 'bullet-list') {
      expect(jammedBlocks[0].items).toHaveLength(3);
      expect(jammedBlocks[0].items[1].lead).toBe('大昌市某居民楼');
      expect(jammedBlocks[0].items[2].lead).toBe('本地灵异论坛');
    }

    // `<br>` + ordered list + heading
    const htmlBreaks = '### 场外动态<br>1. 线索一：走廊灯灭<br>2. 线索二：后门轻响';
    const htmlBlocks = parseStructuredDetailsBody(htmlBreaks);
    expect(htmlBlocks.map((b) => b.kind)).toEqual(['heading', 'ordered-list']);

    // Multi-line prose list detection
    expect(isMultiLineListParagraph('- 第一条\n- 第二条')).toBe(true);
    expect(isMultiLineListParagraph('1. 甲<br>2. 乙')).toBe(true);
    expect(isMultiLineListParagraph('- 只有一条')).toBe(false);
    expect(isMultiLineListParagraph('普通长段落没有换行。')).toBe(false);
  });

  it('keeps inline animal sounds/onomatopoeia/emphasis quotes unbroken and rejects body-part speakers like 用肉垫', () => {
    const catShot =
      '她说完，眼角余光正好扫见脚边那只三花猫突然抬起前爪，用肉垫轻轻扒拉了两下你的裤脚，随后歪着脑袋冲着你的左袖口又“喵”了一声，声音比方才还软了几分。女子垂眼看着那只毫不怕人的胖三花，唇角微不可查地牵动了一下，极快地掠过一抹近乎好笑的神色，又随口补了一句：';
    const chunks = analyzeProseParagraphChunks(catShot, [], null);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].kind).toBe('narrative');

    const inlineSamples = [
      '门板“砰”地一声撞在墙上，震得屋梁落灰。',
      '他瞪着眼，从牙缝里挤出个“滚”字，随即转身离开。',
      '老道把“天命”二字咬得很重，声音沙哑低沉。',
      '门口正上方挂着“算学馆”的匾额，木漆已经剥落。',
      '掌心铜钱忽然发出“嗡”的一声轻响，旋即安静下来。',
    ];
    for (const sample of inlineSamples) {
      const res = analyzeProseParagraphChunks(sample, [], null);
      expect(res.every((c) => c.kind !== 'speech'), sample).toBe(true);
    }

    expect(extractUniqueParagraphSubject('用肉垫轻轻扒拉了两下你的裤脚，随后歪着脑袋。', [])).toBeNull();
  });

  it('keeps written, inscribed, displayed, and inner-thought quotes inline and prevents scene-cut subject leakage', () => {
    // Exact user screenshot regression: written ledger text after scene cut must stay inline narrative
    const ledgerShot =
      '与此同时，北面礼法堂庭院中一片肃穆静谧。晨光落在一尊丈余高的青黑法典石碑上，照亮了碑面密密麻麻的篆体律文。那名一袭雪白法袍的年轻女祭司已在偏殿长案前落座，素白广袖整齐铺在案面，她执起一支细毫狼毫笔，蘸了少许朱砂，在今日值守簿的东演武场一栏工整写下“辰时三刻，公开挑战三局，无重伤亡命，合乎院规”几行小字。笔尖离纸时顿了顿，她合上簿册，指尖轻抚过雪白衣襟下方微凉的法印纹章，静听着殿外檐角铜铃在秋风中发出的清越脆响。';
    expect(isSceneTransitionParagraph(ledgerShot)).toBe(true);
    const shotChunks = analyzeProseParagraphChunks(
      ledgerShot,
      [{ name: '方盈', id: 'c_fy' }],
      { name: '方盈', id: 'c_fy' },
    );
    expect(shotChunks).toHaveLength(1);
    expect(shotChunks[0].kind).toBe('narrative');

    // Broad written / inscribed / displayed / thought variants
    const nonSpokenSamples = [
      '信纸上工整写着：“三日后子时，城西渡口一见，切勿声张。”',
      '石碑上刻着：“擅入禁地者，废去修为。”',
      '手机屏幕上弹出一条消息：“别回头，直接从前门走。”',
      '案头纸条上只有“辰时三刻，公开挑战三局”几行小字。',
      '她心中默念：“今日绝不可暴露修为。”',
    ];
    for (const sample of nonSpokenSamples) {
      const res = analyzeProseParagraphChunks(sample, [{ name: '方盈' }], { name: '方盈' });
      expect(res.every((c) => c.kind !== 'speech'), sample).toBe(true);
    }

    // Positive vocal reading aloud stays a speech block
    const readAloud = analyzeProseParagraphChunks(
      '她展开纸条，轻声念道：“辰时三刻，公开挑战三局。”',
      [{ name: '女祭司' }],
      null,
    );
    expect(readAloud.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (readAloud[1].kind === 'speech') {
      expect(readAloud[1].text).toBe('“辰时三刻，公开挑战三局。”');
    }

    // Write + speak in same paragraph: written quote stays inline, spoken line becomes speech block
    const mixed = analyzeProseParagraphChunks(
      '她在簿册上写下“合乎院规”四字，合上簿册轻声道：“退下吧。”',
      [{ name: '女祭司' }],
      { name: '女祭司' },
    );
    expect(mixed.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (mixed[1].kind === 'speech') {
      expect(mixed[1].text).toBe('“退下吧。”');
      expect(mixed[1].speakerName).toBe('女祭司');
    }

    // Scene-cut resets stale subject (`方盈`) and resolves newly introduced unnamed role (`女祭司`)
    const priestessCut = analyzeProseParagraphChunks(
      '与此同时，北面礼法堂中。那一袭雪白法袍的年轻女祭司已在长案前落座，她轻声道：“合乎院规。”',
      [{ name: '方盈', id: 'c_fy' }],
      { name: '方盈', id: 'c_fy' },
    );
    expect(priestessCut.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (priestessCut[1].kind === 'speech') {
      expect(priestessCut[1].speakerName).toBe('女祭司');
    }

    // Scene-cut with no new named/role speaker stays cleanly anonymous (never leaks `方盈`)
    const anonCut = analyzeProseParagraphChunks(
      '另一边，偏殿檐下传来一声轻叹：“终究还是太急了。”',
      [{ name: '方盈', id: 'c_fy' }],
      { name: '方盈', id: 'c_fy' },
    );
    expect(anonCut.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (anonCut[1].kind === 'speech') {
      expect(anonCut[1].speakerName).toBeNull();
    }

    // Verify AI speaker attribution & unified post-turn prompts explicitly skip written/inscribed/thought quotes
    const saMsgs = buildSpeakerAttributionMessages({ prose: ledgerShot, knownCastNames: ['方盈'] });
    expect(saMsgs[0].content).toContain('写下的字');
    expect(saMsgs[0].content).toContain('值守簿记录');
    expect(saMsgs[0].content).toContain('与此同时/另一边');

    const mockSession: TheaterSession = {
      id: 's_written_test',
      title: '测试',
      userName: '月',
      characterName: '叙事者',
      persona: '',
      presetId: 'default',
      characterCardId: null,
      enabledWorldBookIds: [],
      pureTavernMode: false,
      canon: null,
      messages: [
        {
          id: 't_w1',
          role: 'assistant',
          name: '叙事者',
          content: '他轻声道：“退下吧。”',
          swipes: ['他轻声道：“退下吧。”'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      localVars: {},
      createdAt: 1,
      updatedAt: 1,
    };
    const { messages: ptMsgs } = buildUnifiedPostTurnMessages(mockSession, {
      scope: { includeCast: false, includeChronicle: false, includeSpeakers: true },
      primaryTurnId: 't_w1',
    });
    expect(ptMsgs[0].content).toContain('写下的字/簿册记录/碑文');
    expect(ptMsgs[0].content).toContain('与此同时/另一边');
  });

  it('drops orphan punctuation-only lines and strips stray leading punctuation after speech blocks', () => {
    // Exact user screenshot regression: trailing `。` after quote must NOT become its own line
    const girlLine =
      '那位鹅黄襦裙的女学子更是瞪大了眼睛，恍然大悟地拍了一下自己的额头，小声嘀咕了一句“原来是这儿”。';
    const chunks = analyzeProseParagraphChunks(girlLine, [{ name: '鹅黄襦裙女学子' }], null);
    expect(chunks.map((c) => c.kind)).toEqual(['narrative', 'speech']);
    if (chunks[1].kind === 'speech') {
      expect(chunks[1].text).toBe('“原来是这儿”');
    }

    // Trailing `！` / `？` / `……` variants
    expect(
      analyzeProseParagraphChunks('他惊呼道“不好”！', [], null).map((c) => c.kind),
    ).toEqual(['narrative', 'speech']);
    expect(
      analyzeProseParagraphChunks('她低声问道“真的吗”……', [], null).map((c) => c.kind),
    ).toEqual(['narrative', 'speech']);

    // Leading stray punctuation stripped from post-quote narrative
    const midComma = analyzeProseParagraphChunks('“真巧”，他笑道，“又见面了。”', [], null);
    expect(midComma.map((c) => c.kind)).toEqual(['speech', 'narrative', 'speech']);
    if (midComma[1].kind === 'narrative') {
      expect(midComma[1].text).toBe('他笑道，');
    }

    // Standalone punctuation paragraph drops cleanly while scene dividers remain
    expect(analyzeProseParagraphChunks('。', [], null)).toEqual([]);
    expect(analyzeProseParagraphChunks('---', [], null)).toEqual([{ kind: 'scene-divider' }]);
    expect(analyzeProseParagraphChunks('· · ·', [], null)).toEqual([{ kind: 'scene-divider' }]);
  });
});
