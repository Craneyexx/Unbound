import assert from 'node:assert/strict';
import { workshopDriver } from '../workshop/visit.mjs';

export const note = '棱镜背面刻着海鸟的归期。';
export const action = '雾散之前，我该往哪里去？';
export const answer = '林汐身穿青色风衣，走进大厅。';

export function embeddings(input) {
  return {data: input.map((value,index)=>({index, embedding: !index || value.includes(note) ? [1,0] : [0,1]})).reverse()};
}

export async function settingsWalk(evaluate, endpoint, capture, reload) {
  let driver = await workshopDriver(evaluate);
  const tap = (...args) => driver.tap(...args);
  const fill = (...args) => driver.fill(...args);
  const text = (...args) => driver.text(...args);
  const ready = id => driver.step('ready',id);
  const mobile = await evaluate('innerWidth<900');
  const wait = ms => new Promise(r=>setTimeout(r,ms));
  const views=[];
  const photo = async (theme,scene) => {
    await wait(270);
    const result = await evaluate(`(()=>{
      const shown = el => el.getClientRects().length && !el.closest('[aria-hidden=true]');
      const root = document.querySelector('[role=dialog]') || document.querySelector('.prefs');
      const small = Array.from(root.querySelectorAll('textarea,input:not([type=range]):not([type=checkbox]),select'))
       .filter(e=>shown(e)&&parseFloat(getComputedStyle(e).fontSize)<16).map(e=>e.dataset.testid||e.tagName);
      const spill = Array.from(root.querySelectorAll('button,input,textarea,select,h1,h2,h3,article')).filter(e=>{
        const r=e.getBoundingClientRect();
        return shown(e) && (r.left < -1 || r.right > innerWidth+1);
      }).map(e=>e.dataset.testid||e.tagName);
      return {theme:document.documentElement.dataset.theme,width:innerWidth,height:innerHeight,small,spill};
    })()`);
    const name=theme+'-'+scene;
    await capture(name);
    views.push({name,...result});
    assert.equal(result.theme,theme);
    if(mobile)assert.deepEqual(result.small,[],name+' input font');
    assert.deepEqual(result.spill,[],name+' overflow');
  };
  const choose = async part => {
    const map = {
      appearance: 'settings-appearance',
      routes: 'settings-go-workshop-compass',
      archive: 'settings-vault-archive',
      advanced: 'settings-diagnostics',
    };
    await tap('tab-settings');
    if (mobile && await driver.step('visible','settings-back')) await tap('settings-back');
    await tap(map[part] || ('settings-' + part));
  };
  const add = async (kind,label,model) => {
    await tap('route-kind-'+kind);
    await tap('route-add');
    await fill('input-route-label',label);
    await fill('input-endpoint-url',endpoint);
    await fill('input-model-name',model);
    if (endpoint.startsWith('http:')) await tap('checkbox-approve-cleartext');
    await tap('btn-save-route');
    await driver.step('gone','settings-sheet');
    await text('route-model',model);
  };
  await tap('tab-settings');
  await choose('routes');
  if(!await driver.step('visible','model-route-item')) await add('chat','潮汐 · 正文','tide-story');
  await add('chat','岸灯 · 备用','lantern-text');
  await add('image','暗房 · 定妆','silver-print');
  await add('embedding','索引 · 海图','atlas-vector');
  await text('model-route-item','已停用');
  await tap('route-toggle');
  await tap('route-confirm');
  await text('model-route-item','已授权');
  await tap('assistance-people');
  await ready('assistance-people');
  await tap('tab-tavern');
  await tap('workshop-bank');
  await tap('new-bank');
  await fill('bank-title','无字航标');
  await fill('bank-content',note);
  await tap('save-bank');
  await text('tavern-bank-item','无字航标');
  await reload();
  driver=await workshopDriver(evaluate);
  await tap('tab-theater');
  await tap('btn-open-theater-drawer');
  await tap('btn-new-session');
  await driver.step('gone','btn-close-sheet');
  await fill('input-theater-action',action);
  await tap('btn-send-action');
  await text('theater-stage',answer);
  await ready('btn-open-theater-drawer');
  const open = async id => {await tap('btn-open-theater-drawer');await tap('drawer-tab-'+id);};
  for(const theme of ['paper','ink-night']){
    await tap('tab-settings');
    await choose('appearance');
    await tap(theme==='paper'?'btn-theme-paper':'btn-theme-ink');
    await evaluate("document.querySelector('main').scrollTop=0");
    await photo(theme,'01-appearance');
    await evaluate("document.querySelector('main').scrollTop=document.querySelector('main').scrollHeight");
    await photo(theme,'02-custom');
    if(mobile){await tap('settings-back');await photo(theme,'00-index');}
    await choose('routes');
    await ready('assistance-people');
    await photo(theme,'03-priority');
    await tap('route-edit');
    await photo(theme,'04-editor');
    await tap('settings-close');
    await tap('route-kind-image');
    await photo(theme,'05-cinema');
    await tap('route-kind-embedding');
    await photo(theme,'06-vector');
    await tap('route-toggle');
    await text('model-route-item','已停用');
    await tap('route-toggle');
    await photo(theme,'07-consent');
    await tap('route-confirm');
    await text('model-route-item','已授权');
    await choose('archive');
    await photo(theme,'08-archive');
    await choose('advanced');
    await ready('btn-run-storage-probe');
    await photo(theme,'09-advanced');
    await tap('tab-theater');
    await tap('btn-open-theater-drawer');
    await tap('btn-menu-open-log-center');
    await text('recall-status','语义排序');
    await photo(theme,'10-retrieval');
    await tap('tab-theater');
    await open('recap');
    await tap('btn-polish-recap');
    await ready('btn-confirm-assist');
    await photo(theme,'11-recap');
    await tap('btn-close-sheet');
    await open('cast');
    await text('cast-dossier-item','林汐');
    await photo(theme,'12-people');
    await tap('btn-close-sheet');
  }
  await reload();
  driver=await workshopDriver(evaluate);
  await tap('tab-theater');
  await open('cast');
  await text('cast-dossier-item','林汐');
  await tap('btn-close-sheet');
  return views;
}
