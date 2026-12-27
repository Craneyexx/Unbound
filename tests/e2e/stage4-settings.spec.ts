import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { settingsWalk, embeddings, action, answer, note } from '../settings/walk.mjs';

function tools(page: Page) {
  const by = (id:string) => page.getByTestId(id);
  const tap = async (id:string) => {
    await by(id).click();
    if (id === 'tab-tavern') {
      const listBtn = by('workshop-view-list');
      await listBtn.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      if ((await listBtn.isVisible()) && (await listBtn.getAttribute('aria-pressed')) !== 'true') {
        await listBtn.click();
      }
    }
  };
  const open = async (id:string) => {
    const map: Record<string, string> = {
      appearance: 'settings-appearance',
      routes: 'settings-go-workshop-compass',
      archive: 'settings-vault-archive',
      advanced: 'settings-diagnostics',
    };
    await tap('tab-settings');
    if (await by('settings-back').isVisible()) {
      await tap('settings-back');
    }
    await tap(map[id] ?? ('settings-' + id));
  };
  const add = async (model:string,url:string,key?:string) => {
    await tap('route-add');
    await by('input-endpoint-url').fill(url);
    await by('input-model-name').fill(model);
    if (key) await page.getByPlaceholder(/^API Key/).fill(key);
    await tap('btn-save-route');
    await expect(by('settings-sheet')).toHaveCount(0);
  };
  return {by,tap,open,add};
}

for (const [width,height] of [[1280,800],[390,844]]) {
  test('stage4 · consent to cast, two-theme visual review '+width, async({page,browserName})=>{
    test.setTimeout(120000);
    const dir='artifacts/stage4/'+(process.env.STAGE4_RUN||'browser')+'/'+browserName+'-'+width;
    mkdirSync(dir,{recursive:true});
    const sent:string[]=[];
    const errors:string[]=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/__dev_proxy*',async route=>{
      const body=route.request().postDataJSON();
      sent.push(body.model);
      if(body.input){
        expect(body.input).toEqual([action,note]);
        return route.fulfill({json:embeddings(body.input)});
      }
      const serialized = JSON.stringify(body.messages);
      if (
        serialized.includes('AI 人物建档与动态羁绊审阅器') ||
        serialized.includes('统一幕后场记总管')
      ) {
        return route.fulfill({
          json: {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    cast: [
                      {
                        name: '林汐',
                        importance: 'major',
                        present: true,
                        roleTag: '同行者',
                        appearance: { outfit: '青色风衣' },
                        favorabilityTier: 'friendly',
                        favorabilityImpression: '主动走入大厅汇合',
                        favorabilityReason: '身穿青色风衣走进大厅与主角照面',
                      },
                    ],
                  }),
                },
              },
            ],
          },
        });
      }
      expect(serialized).toContain(note);
      return route.fulfill({json:{choices:[{message:{content:answer}}]}});
    });
    await page.setViewportSize({width,height});
    await page.goto('/');
    const views=await settingsWalk(script=>page.evaluate(script),'http://127.0.0.1:18181/v1',async name=>{
      await page.screenshot({path:dir+'/'+name+'.png'});
    },async()=>{await page.reload();});
    writeFileSync(dir+'/layout.json',JSON.stringify(views,null,2));
    expect(sent.slice(0, 2)).toEqual(['atlas-vector','tide-story']);
    expect(sent).toContain('tide-story');
    expect(errors).toEqual([]);
  });
}

test('stage4 · exact HTTP approval, credential isolation, priority, keyboard and independent switches',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const {by,tap,open,add}=tools(page);
  await open('routes');
  await tap('route-add');
  const endpoint=by('input-endpoint-url');
  await endpoint.fill('http://127.0.0.1:18220/v1');
  await by('input-model-name').fill('route-a');
  await expect(by('btn-save-route')).toBeDisabled();
  await tap('checkbox-approve-cleartext');
  await page.getByPlaceholder(/^API Key/).fill('local-only-fake');
  await endpoint.fill('http://127.0.0.1:18220/v2');
  await expect(page.getByPlaceholder(/^API Key/)).toHaveValue('');
  await expect(by('checkbox-approve-cleartext')).not.toBeChecked();
  await expect(by('btn-save-route')).toBeDisabled();
  await tap('checkbox-approve-cleartext');
  await tap('btn-save-route');
  await expect(by('settings-sheet')).toHaveCount(0);
  await add('route-b','https://example.invalid/v1','fixture-only-key');
  await by('route-up').last().click();
  await expect(by('route-model').first()).toHaveText('route-b');
  await by('route-edit').first().click();
  await endpoint.fill('https://other.invalid/v1');
  await expect(by('route-keep-key')).toHaveCount(0);
  await tap('btn-save-route');
  await expect(by('settings-sheet')).toHaveCount(0);
  await tap('route-add');
  await page.keyboard.press('Escape');
  await expect(by('settings-sheet')).toHaveCount(0);
  await tap('route-add');
  await page.mouse.click(5,5);
  await expect(by('settings-sheet')).toHaveCount(0);
  await tap('assistance-recap');
  await expect(by('assistance-recap')).toHaveAttribute('aria-checked','false');
  expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('fixture-only-key');
  const network:string[]=[];
  await page.route('**/__dev_proxy*',async r=>{
    network.push(r.request().postDataJSON().model);
    expect(r.request().headers().authorization).toBeUndefined();
    await r.fulfill({status:503,body:'unavailable'});
  });
  await tap('tab-theater');
  await by('input-theater-action').fill('在此稍候。');
  await tap('btn-send-action');
  await expect(by('theater-status')).toContainText('503');
  expect(network).toEqual(['route-b']);
  await tap('btn-open-theater-drawer');
  await tap('drawer-tab-recap');
  await expect(by('btn-polish-recap')).toBeDisabled();
  await page.reload();
  await open('routes');
  await expect(by('route-model')).toHaveText(['route-b','route-a']);
  await expect(by('assistance-recap')).toHaveAttribute('aria-checked','false');
});

test('stage4 · unavailable semantic route falls back locally, cancellation never submits chat',async({page})=>{
  await page.goto('/');
  const {by,tap,open,add}=tools(page);
  const sent:string[]=[];
  let release!:()=>void;
  const timeout=new Promise<void>(ok=>{release=ok;});
  await page.route('**/__dev_proxy*',async r=>{
    const body=r.request().postDataJSON();
    sent.push(body.model);
    if(body.input){
      expect(r.request().headers().authorization).toBe('Bearer vector-test');
      if(sent.length>2) await timeout;
      return r.fulfill({status:503,body:'provider-private'});
    }
    expect(r.request().headers().authorization).toBe('Bearer chat-test');
    expect(JSON.stringify(body.messages)).toContain('玉兰树下有一本旧账册');
    return r.fulfill({json:{choices:[{message:{content:'海风吹起旧纸。'}}]}});
  });
  await open('routes');
  await add('chat','https://chat.invalid/v1','chat-test');
  await tap('route-kind-embedding');
  await add('vector','https://vector.invalid/v1','vector-test');
  await tap('route-toggle');
  await tap('route-confirm');
  await expect(by('model-route-item')).toContainText('已授权');
  await tap('tab-tavern');
  await tap('workshop-bank');
  await tap('new-bank');
  await by('bank-title').fill('杜鹃山');
  await by('bank-content').fill('杜鹃山的玉兰树下有一本旧账册。');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toContainText('杜鹃山');
  expect(sent).toHaveLength(0);
  await tap('tab-theater');
  await by('input-theater-action').fill('杜鹃山的传闻');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('海风吹起旧纸。');
  await tap('btn-open-theater-drawer');
  await tap('btn-menu-open-log-center');
  await expect(by('workshop-compass-logs-host')).toBeVisible();
  await expect(by('recall-status')).toContainText('本地检索');
  await expect(by('request-log-section')).not.toContainText('provider-private');
  await tap('tab-theater');
  await by('input-theater-action').fill('杜鹃山还有谁？');
  await tap('btn-send-action');
  await expect.poll(()=>sent.length).toBe(3);
  await tap('btn-abort-stream');
  release();
  await expect(by('theater-status')).toContainText('已停止');
  await expect(by('theater-stage')).toContainText('海风吹起旧纸。');
  expect(sent).toEqual(['vector','chat','vector']);
});

test('stage4 · ZIP reload, conflicts and independent credentials',async({page,browser})=>{
  const {by,tap,open,add}=tools(page);
  await page.goto('/');
  await open('routes');
  await add('model-should-stay-private','https://test.invalid/v1','secret-example-only');
  await tap('tab-tavern');
  await tap('workshop-bank');
  await tap('new-bank');
  await by('bank-title').fill('海图');
  await by('bank-content').fill('留在本机的潮水表。');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toContainText('潮水表');
  await tap('tab-theater');
  await tap('btn-open-theater-drawer');
  await tap('btn-new-session');
  await expect(by('theater-drawer')).toHaveCount(0);
  await open('archive');
  const download=page.waitForEvent('download');
  await tap('btn-export-archive-zip');
  const file=await (await download).path();
  const bytes=readFileSync(file);
  expect(bytes.toString('utf8')).not.toMatch(/secret-example-only|model-should-stay-private/);
  const fresh=await browser.newPage({viewport:{width:390,height:844}});
  try{
    await fresh.goto(page.url());
    const ui=tools(fresh);
    await ui.open('archive');
    await ui.by('input-import-archive').setInputFiles({name:'迁移.zip',buffer:bytes,mimeType:'application/zip'});
    await expect(ui.by('archive-import-result')).toContainText('已导入');
    await fresh.reload();
    await ui.tap('tab-tavern');
    await ui.tap('workshop-bank');
    await expect(ui.by('tavern-bank-item')).toContainText('潮水表');
    await ui.open('routes');
    await expect(ui.by('model-route-item')).toHaveCount(0);
  } finally { await fresh.close(); }
  await by('input-import-archive').setInputFiles({name:'副本.zip',buffer:bytes,mimeType:'application/zip'});
  await expect(by('btn-import-confirm')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(by('settings-sheet')).toHaveCount(0);
});
