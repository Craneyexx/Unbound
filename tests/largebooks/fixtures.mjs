import { createHash } from 'node:crypto';
import { createStoreZipBytes } from '../../src/core/archive/simpleZip.ts';

// Entirely synthetic; the two markers distinguish full-book search from loaded-spine search.
const headings = ['雾灯', '海图', '归航', '夜汐', '北斗', '古港', '听潮', '潮线'];
const journal = [
  '天还没亮，领航员已披上短外套，走到船头。他把铜制罗盘托在手里，任那根细小的针摇晃了几圈，才小心记下舵角。海面正起一层浅雾，星星一颗一颗落下去。',
  '我们从礁石间绕行，右舷的海水由碧绿渐渐变得深蓝。舷梯下传来轻轻一响，像有人在舱门上叩了两下。她从旧帆布袋里翻出一枚贝壳，放在航海图边压住了纸角。',
  '港口只留了一盏灯，隔着雨，忽明忽暗。信上说，等到晚潮把搁浅的小船托起来，沿着两岸的石柱往回走，就能看见长满苔藓的旧码头，也能见到卖花的人。',
  '午后，几只燕鸥贴着桅杆飞过，海风把厨房飘出的香气送上了甲板。她用铅笔在航海志上描了一道弧线，标出今天的航程，又用细绳量了量离下一处岛屿的距离。',
];
const repeated = '航海日志';
const end = '澄碧琉璃潮汐钟';
const titleOf = i => '第' + (i + 1) + '章 ' + headings[i % headings.length];

function chart(index) {
  const x = 60 + (index * 13) % 370;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="152" viewBox="0 0 480 152">
    <rect width="480" height="152" fill="#264455"/><circle cx="${x}" cy="48" r="24" fill="#f1d7a0"/>
    <path d="M0 88L65 40L100 73L190 14L260 76L313 57L375 80L416 36L480 80V152H0" fill="#436f76"/>
    <path d="M0 75Q120 110 235 86T480 80V152H0" fill="#82ada4"/>
    <path d="M0 119Q114 87 260 117T480 109V152H0" fill="#336069"/>
    <path d="M224 106l-5 -10h49l-10 10zM244 52v40h-21zM247 65v27h14z" fill="#fff2cb"/>
  </svg>`;
}

function atlas(title, chapters, probe) {
  const entries = [];
  const add = (name, source) => entries.push({ name, data: Buffer.from(source) });
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
    <rootfiles><rootfile full-path="SEA/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const file = i => 'text/page' + i + '.xhtml';
  const manifest = chapters.map((_, i) =>
    `<item id="s${i}" href="${file(i)}" media-type="application/xhtml+xml"/>
     <item id="p${i}" href="maps/${i}.svg" media-type="image/svg+xml"/>`).join('');
  add('SEA/content.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
    <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:identifier id="id">urn:unbound:atlas</dc:identifier><dc:title>${title}</dc:title>
      <dc:creator>远航记录组</dc:creator><dc:language>zh-CN</dc:language>
      <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    </metadata>
    <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="style" href="css/theme.css" media-type="text/css"/>${manifest}</manifest>
    <spine>${chapters.map((_, i) => '<itemref idref="s' + i + '"/>').join('')}</spine></package>`);
  const doc = (body, css = '') => `<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
    <head><title>${title}</title>${css}</head><body>${body}</body></html>`;
  add('SEA/nav.xhtml', doc(`<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol>
    ${chapters.map((_, i) => `<li><a href="${file(i)}">${titleOf(i)}</a></li>`).join('')}</ol></nav>`));
  add('SEA/css/theme.css', `h1 {text-align:center;font-size:1.4em} p.note {text-align:right;font-style:italic}
    figure {margin:1em 0} figcaption {text-align:center;font-size:.82em} img {width:100%;display:block}
    p.line {text-indent:2em;margin:.8em 0} strong {font-weight:bold}`);
  chapters.forEach((lines, i) => {
    add('SEA/maps/' + i + '.svg', chart(i));
    add('SEA/' + file(i), doc(`<h1>${titleOf(i)}</h1>${probe}
      <p class="note">${lines[0]}</p>
      <figure><img alt="第${i + 1}幅航道图" src="../maps/${i}.svg"/><figcaption>岛外 · 航路 ${i + 1}</figcaption></figure>
      ${lines.slice(1).map((text, k) => `<p class="line"><strong>${k + 1}.</strong> ${text}</p>`).join('\n')}`,
      '<link rel="stylesheet" type="text/css" href="../css/theme.css"/>'));
  });
  return Buffer.from(createStoreZipBytes(entries));
}

export function makeSample(format, probe = '') {
  const txt = format === 'txt';
  const count = probe ? 2 : txt ? 192 : 144;
  const title = txt ? '航海志·听潮' : '海岛航图·星帆';
  const chapters = Array.from({ length: count }, (_, i) => [
    repeated + ' · ' + (i === count - 1 ? end : '第' + (i + 1) + '天'),
    ...Array.from({ length: 72 }, (_, k) => journal[(i + k) % journal.length]),
  ]);
  const text = chapters.map((lines, i) => [titleOf(i), ...lines].join('\r\n')).join('\r\n\r\n');
  const bytes = txt ? Buffer.from(text) : atlas(title, chapters, probe);
  return {
    bytes, title, end, repeated, firstTitle: titleOf(0), lastTitle: titleOf(count - 1),
    type: txt ? 'text/plain' : 'application/epub+zip',
    stats: { format, count, hanCharacters: text.match(/\p{Script=Han}/gu).length,
      bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}
