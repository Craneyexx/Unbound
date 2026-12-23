import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';

// These local fixtures are deliberately nested and include sentinel connection
// fields. They are never sent to a public host or included in a release.
export const character = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  binding: { vendor: '潮汐', api_key: 'NEVER_EXPORT' },
  data: {
    name: '沈青崖',
    tags: ['南汀渡口', '守灯人'],
    description: '守着南汀最后一班渡船的船夫。左手虎口留着一道旧伤，袖中常藏一把铜钥匙。',
    personality: '寡言，听人说完才答。遇到旧识，会先问河对岸的灯还亮不亮。',
    scenario: '暮潮暂歇。一盏孤灯在雾里摇动，空船顺流抵岸。',
    mes_example: '<START>\n{{user}}：今夜还开船吗？\n{{char}}：再等一个人。',
    first_mes: '“末班船还没开。”{{char}}抬起灯，示意我看水面。',
    alternate_greetings: [
      '雾漫过石阶。{{char}}递来一把铜钥匙，低声说：“替我收好，别让船上的人看见。”',
      '桥头雨停，他从伞下递来半封未干的信。',
    ],
    character_book: {
      name: '守灯人手记',
      entries: [
        {
          id: 3,
          keys: ['铜钥匙'],
          comment: '钥匙的来处',
          content: '钥匙只开船尾暗柜。',
          enabled: true,
          position: 'before_char',
          decor: { shape: '杏叶' },
        },
        {
          id: 7,
          keys: ['旧伤'],
          comment: '未愈的伤',
          content: '虎口旧伤来自一根断缆。',
          enabled: true,
          position: 'after_char',
        },
      ],
    },
    extensions: {
      regex_scripts: [
        {
          id: 'inside',
          scriptName: '去除旁白标记',
          findRegex: '/〈旁白〉/g',
          replaceString: '',
          placement: [2],
          markdownOnly: true,
          extra: { enabled: true },
        },
      ],
      secret_key: 'NEVER_EXPORT',
      third_party: { ink: '松烟' },
    },
  },
};

export function portraitCard() {
  const png = readFileSync(new URL('../fixtures/stage2-portrait.png', import.meta.url));
  const payload = Buffer.from('ccv3\0' + Buffer.from(JSON.stringify(character)).toString('base64'));
  const type = Buffer.from('tEXt');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, payload])));
  return Buffer.concat([png.subarray(0, -12), length, type, payload, crc, png.subarray(-12)]);
}

export const lore = {
  name: '南汀水志',
  scanDepth: 8,
  extra: { edition: '上卷', accessToken: 'NEVER_EXPORT' },
  entries: {
    2: {
      uid: 2,
      comment: '回潮时刻',
      key: ['南汀'],
      content: '每逢初七，南汀的水位会在入夜前回落三尺。',
      constant: true,
      order: 40,
      position: 0,
    },
    7: {
      uid: 7,
      comment: '渡口暗号',
      key: ['渡口', '码头'],
      keysecondary: ['灯', '落雨'],
      selective: true,
      selectiveLogic: 0,
      content: '渡口有个旧约，灯亮三次，船才靠岸。',
      order: 60,
      position: 4,
      depth: 1,
      vendor: { tint: 'olive' },
    },
    9: {
      uid: 9,
      comment: '旧信封口',
      key: ['旧信'],
      content: '拆信前要先辨认火漆上的舟纹。',
      position: 1,
      order: 90,
    },
  },
};
export const rules = [
  {
    id: 'brackets',
    scriptName: '除去舞台标记',
    findRegex: '/【台词】/g',
    replaceString: '',
    placement: [1, 2],
    trimStrings: ['旁白'],
    extra: { vendor: '叶', api_key: 'NEVER_EXPORT' },
  },
  {
    id: 'speaker',
    scriptName: '整理引语',
    findRegex: '/「([^」]+)」/g',
    replaceString: '“$1”',
    placement: [2],
    markdownOnly: true,
    minDepth: 0,
    maxDepth: 5,
  },
  {
    id: 'note',
    scriptName: '旁注只进提示词',
    findRegex: '/〈注〉/g',
    replaceString: '',
    placement: [2, 5],
    promptOnly: true,
  },
  {
    id: 'silence',
    scriptName: '合并重复的省略号',
    findRegex: '/…{3,}/g',
    replaceString: '……',
    placement: [2],
  },
];
export const reply = {
  name: '渡口小事',
  qrList: [
    {
      id: 1,
      label: '借灯',
      message: '我向他借了盏灯，蹲下查看石阶上的水痕。',
      extra: { css: 'color:inherit' },
    },
    { id: 2, label: '问渡', message: '我指着江面上的雾。\n“今晚还有船来吗？”' },
    { id: 3, label: '静候', message: '我退到廊下，听雨落在木板上。' },
  ],
};
export const bankText =
  '## 旧日航路\n\n南汀的渡口依潮汐开船。船身印着三道水纹，掌舵人凭它辨认旧船。\n\n修伞铺的执照收在楼下。';
export const sample = '屋檐还在落雨。\n我走到渡口，问他那盏灯是谁点的。';
export const traceSample = '【台词】他指向河心，「那艘船要回来了。」';
export const textBook = [
  '第一章 潮生',
  '南汀人认得潮水的声音。渡口的灯亮起时，守灯人沈青崖就会提着灯走下石阶。',
  ...Array.from(
    { length: 70 },
    (_, i) =>
      '潮汐簿第' +
      (i + 1) +
      '页。南汀渡口有两艘船，唯有船尾刻着水纹的那一艘，才会在雾起时驶向江心。',
  ),
  '第二章 隔岸',
  '未来篇章不可出现在试读摘录中。',
].join('\n');
