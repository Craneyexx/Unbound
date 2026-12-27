import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  workshopDriver,
  seedWorkshop,
  reviewWorkshop,
  reviewEmptyWorkshop,
} from '../workshop/visit.mjs';

const appId = 'app.unbound.story';
const params = {
  temperature: 0.51,
  top_p: 0.87,
  top_k: 23,
  presence_penalty: -0.33,
  frequency_penalty: 0.12,
  max_tokens: 1800,
};
const action = '【台词】渡口 灯 落雨 铜钥匙 南汀航路';
const doc = '掌舵人凭它辨认旧船';
const hint = '听潮声：南汀';
const loreLine = '灯亮三次，船才靠岸。';

async function reloadDriver(cdp) {
  const previous = await cdp.evalJs('performance.timeOrigin');
  await cdp.evalJs('setTimeout(()=>location.reload(),50);true');
  const stop = Date.now() + 25000;
  while (Date.now() < stop) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const live = await cdp
      .evalJs(
        'performance.timeOrigin!==' +
          previous +
          ' && !!document.querySelector("[data-testid=tab-tavern]")',
      )
      .catch(() => false);
    if (live) return workshopDriver(cdp.evalJs);
  }
  throw new Error('WebView reload did not reach app shell');
}

export async function largeOpening(cdp, adbPath, serial) {
  const { tap, text, json } = await workshopDriver(cdp.evalJs);
  await tap('tab-tavern');
  await tap('workshop-card');
  const first = '还在岸边等候。';
  const long = '潮'.repeat(900000) + '🪶末页';
  const name = '长篇候选验证';
  await json('card', name, { name, first_mes: first, alternate_greetings: [long] });
  await text('tavern-card-item', name);
  await tap('show-card', name);
  await tap('open-card-greeting');
  await text('theater-stage', first);
  const fresh = await reloadDriver(cdp);
  await fresh.tap('tab-theater');
  await fresh.text('theater-stage', first);
  await fresh.tap('tab-settings');
  await fresh.tap('settings-vault-archive');
  // Capture the actual archive Blob in memory before Android hands it to a
  // file chooser. Never return any other archive data over the debug bridge.
  const intact = await cdp.evalJs(`(async()=>{
    const slice=Blob.prototype.slice;
    let captured;
    Blob.prototype.slice=function(...args){if(this.type.startsWith('application/json'))captured=this;return slice.apply(this,args);};
    try {
      await window.__visitWorkshop.tap('btn-export-archive-json');
      const end=Date.now()+25000;
      while(!captured && Date.now()<end)await new Promise(resolve=>setTimeout(resolve,100));
      if(!captured)throw new Error('No archive JSON');
      const archive=JSON.parse(await captured.text());
      const turn=archive.sessions.find(s=>s.characterName==='长篇候选验证')?.messages[0];
      return turn?.swipes.length===2 && turn.swipes[1]==='潮'.repeat(900000)+'🪶末页';
    }finally{Blob.prototype.slice=slice;}
  })()`);
  assert.equal(intact, true, 'entire original alternate survived SQLite reload + archive export');
  const shell=(...args)=>execFileSync(adbPath,['-s',serial,'shell',...args],{encoding:'utf8'});
  const end=Date.now()+25000;
  let picker=false;
  let lastFocus='';
  while(Date.now()<end){
    const win=shell('dumpsys','window');
    const match=win.match(/mCurrentFocus=[^\r\n]+|mFocusedApp=[^\r\n]+/g);
    lastFocus=match ? match.join(' | ') : '';
    if (/documentsui/i.test(lastFocus)) {picker=true;break;}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  if (!picker) {
    const uiNotice=await cdp.evalJs("document.querySelector('[data-testid=archive-import-result]')?.textContent || ''").catch(()=>'');
    assert.ok(picker,`Android system document picker opened (focus=${lastFocus}, notice=${uiNotice})`);
  }
  const staged=shell('run-as',appId,'ls','cache').split(/\s+/).find(f=>/^unbound-export-[0-9a-f]{32}$/.test(f));
  assert.ok(staged,'One scoped cache file exists');
  const bytes=execFileSync(adbPath,['-s',serial,'exec-out','run-as',appId,'cat','cache/'+staged],{maxBuffer:64*1024*1024});
  const decoded=JSON.parse(bytes.toString('utf8')).sessions.find(s=>s.characterName==='长篇候选验证');
  assert.equal(decoded?.messages[0]?.swipes[1]===long,true,'native cache has complete archive');
  shell('input','keyevent','4');
  for(let i=0;i<40 && shell('run-as',appId,'ls','cache').includes(staged);i++){
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert.ok(!shell('run-as',appId,'ls','cache').includes(staged),'cancel removed export cache file');
  return '2.7 MB alternate greeting opened, reloaded and exported with exact text and supplementary Unicode';
}

export async function runStage3Native({
  cdp,
  runCase,
  telemetry,
  captureAndroidScreen,
  adbPath,
  serial,
  shotsDir,
}) {
  const start = telemetry.chatHits;
  const images = telemetry.imageHits;
  const files = (folder) =>
    execFileSync(
      adbPath,
      ['-s', serial, 'shell', 'run-as', appId, 'ls', '-1', 'files/unbound/' + folder],
      { encoding: 'utf8' },
    )
      .split(/\r?\n/)
      .filter((s) => s.endsWith('.json'));
  let driver = await workshopDriver(cdp.evalJs);
  let welcome = [];
  const shoot = async (name, view) => {
    const filename = captureAndroidScreen('16-stage3-' + name + '.png');
    const png = fs.readFileSync(filename);
    assert.ok(
      png.readUInt32BE(16) >= view.width && png.readUInt32BE(20) >= view.height,
      'native screenshot dimensions',
    );
  };
  await runCase('14. Stage 3: workshop persistence and native file imports', async () => {
    welcome = await reviewEmptyWorkshop(driver, shoot);
    await seedWorkshop(driver);
    const { tap, fill, text, close, step, file } = driver;
    await file('input-import-bank', '口述档案.txt', 'text/plain', '听潮笔记，今晨无风。');
    await tap('save-bank');
    await text('tavern-bank-item', '口述档案');
    await tap('open-recall');
    await fill('recall-query', '南汀航路');
    await text('bank-hit', doc);
    await fill('recall-session', '');
    await step('gone', 'bank-hit');
    await close();
    await tap('workshop-preset');
    await tap('btn-expand-preset-unbound-default-preset');
    await tap('preset-sampling');
    for (const [param, value] of Object.entries(params))
      await fill('sampling-' + param, String(value));
    await tap('save-sampling');
    await step('gone', 'save-sampling');
    await tap('add-prompt');
    await fill('prompt-name', '地方注记');
    await tap('prompt-role-assistant');
    await fill('textarea-edit-prompt', '听潮声：{{getglobalvar::河名}}');
    await tap('btn-save-prompt-edit');
    await text('preset-prompt-row', '地方注记');
    await close();
    await tap('workshop-worldbook');
    await tap('btn-expand-wb', '南汀水志');
    await tap('edit-entry', '渡口暗号');
    await tap('entry-view-trigger');
    await fill('wb-logic', 'AND_ALL');
    await tap('wb-case');
    await tap('wb-words');
    await fill('wb-scan-depth', '3');
    await tap('entry-view-position');
    await fill('wb-order', '73');
    await fill('wb-depth', '1');
    await tap('wb-role-system');
    await tap('btn-add-wb-entry');
    await step('gone', 'btn-add-wb-entry');
    await text('wb-entry-row', '顺序 73');
    await tap('world-view-scan');
    await fill('scan-dialogue', '渡口 灯');
    await text('scan-misses', 'AND_ALL');
    assert.equal(await step('contains', 'scan-hit', loreLine), false);
    await fill('scan-dialogue', action);
    await text('scan-hit', loreLine);
    await text('scan-hit', '次 · 落雨');
    await close();
    await tap('workshop-regex');
    await tap('edit-regex', '整理引语');
    await fill('input-regex-trim', '旁白\n低语');
    await tap('regex-edit-scope');
    await tap('regex-placement-6');
    await fill('regex-max', '8');
    await tap('btn-add-regex');
    await step('gone', 'btn-add-regex');
    await tap('open-trace');
    await fill('input-regex-test-sample', '「低语潮汐」');
    await text('regex-trace-result', '最终结果：“潮汐”');
    await fill('trace-depth', '9');
    await text('regex-trace-result', 'maxDepth 8');
    assert.ok(files('bank').length >= 3, 'DataBank private files');
    assert.ok(files('workshop/tavern_cards').length >= 1, 'PNG private file');
    assert.equal(telemetry.chatHits, start);
    assert.equal(telemetry.imageHits, images);
    return 'PNG V3 + 2 JSON cards, alternate greeting, six sampling fields, library, TXT/MD, scope, AND_ALL, regex depth and trim';
  });
  await runCase(
    '15. Stage 3: reload SQLite and assemble one actual native SSE request',
    async () => {
      driver = await reloadDriver(cdp);
      const { tap, text, step, fill } = driver;
      await tap('tab-tavern');
      await text('tavern-card-item', '沈青崖');
      await tap('workshop-bank');
      await text('tavern-bank-item', '南汀航路');
      await tap('workshop-regex');
      await tap('edit-regex', '整理引语');
      await step('title', 'input-regex-trim', '旁白\n低语');
      await tap('regex-edit-scope');
      await step('title', 'regex-max', '8');
      await driver.close();
      await tap('workshop-worldbook');
      await tap('btn-expand-wb', '南汀水志');
      await text('wb-entry-row', '顺序 73');
      await driver.close();
      await tap('tab-theater');
      await text('theater-stage', '替我收好');
      await fill('input-theater-action', action);
      await tap('btn-send-action');
      await text('theater-stage', '【原生 Android SSE 实测】');
      await step('ready', 'btn-open-theater-drawer');
      assert.equal(telemetry.chatHits, start + 1);
      const body = JSON.parse(telemetry.lastChatPrompt);
      for (const [key, value] of Object.entries(params)) assert.equal(body[key], value, key);
      assert.ok(
        body.messages.some((m) => m.role === 'assistant' && m.content.includes(hint)),
        'custom prompt and global variable',
      );
      for (const required of [doc, loreLine, '钥匙只开船尾暗柜。', '左手虎口'])
        assert.ok(telemetry.lastChatPrompt.includes(required), 'missing ' + required);
      assert.ok(!telemetry.lastChatPrompt.includes('NEVER_EXPORT'), 'connection sentinel');
      assert.ok(!telemetry.lastChatPrompt.includes('修伞铺的执照'), 'unmatched paragraph');
      assert.ok(
        body.messages.some(
          (m) => m.role === 'user' && m.content === action.replace('【台词】', ''),
        ),
        'user input regex',
      );
      return 'WebView reloaded with native storage, 1 request, six parameters, scoped recall, external + card lore, global macro and role verified';
    },
  );
  await runCase('16. Stage 3: Paper and Ink Night workshop visual inventory', async () => {
    const views = [...welcome, ...(await reviewWorkshop(driver, shoot))];
    fs.writeFileSync(path.join(shotsDir, 'stage3-layout.json'), JSON.stringify(views, null, 2));
    assert.equal(telemetry.chatHits, start + 1, 'no repeat requests');
    assert.equal(telemetry.imageHits, images);
    return views.length + ' real adb screenshots with mobile geometry checks';
  });
  await runCase('17. Stage 3: long card opening survives native reload and export', async () => {
    const receipt = await largeOpening(cdp,adbPath,serial);
    assert.equal(telemetry.chatHits, start + 1);
    return receipt;
  });
}
