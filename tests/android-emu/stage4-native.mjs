import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {settingsWalk, note, action} from '../settings/walk.mjs';

export async function runStage4({cdp,runCase,captureAndroidScreen,shotsDir,lanBaseUrl,telemetry}) {
  await runCase('20. Stage 4: route consent, SQLite reload, native vectors, one turn and accepted cast',async ()=>{
    const {chatHits,imageHits}=telemetry;
    const reload=async()=>{
      const previous=await cdp.evalJs('performance.timeOrigin');
      await cdp.evalJs('setTimeout(()=>location.reload(),30);true');
      const end=Date.now()+25000;
      while(Date.now()<end){
        await new Promise(r=>setTimeout(r,150));
        if(await cdp.evalJs('performance.timeOrigin!=='+previous+' && !!document.querySelector("[data-testid=tab-theater]")').catch(()=>false)) return;
      }
      throw Error('App not ready after reload');
    };
    const views=await settingsWalk(cdp.evalJs,lanBaseUrl,async name=>{
      captureAndroidScreen('20-'+name+'.png');
    },reload);
    writeFileSync(join(shotsDir,'stage4-layout.json'),JSON.stringify(views,null,2));
    assert.equal(telemetry.vectorCalls.length,1);
    const [batch]=telemetry.vectorCalls;
    assert.equal(batch.authorized,false,'vector must not carry the text key');
    assert.equal(batch.model,'atlas-vector');
    assert.equal(batch.input[0],action);
    assert.ok(batch.input.includes(note));
    assert.ok(telemetry.lastChatPrompt.includes(note));
    assert.equal(telemetry.chatHits,chatHits+1);
    assert.ok(telemetry.castReviewHits>=1,'expected automatic AI cast review after turn save');
    assert.equal(telemetry.imageHits,imageHits);
    return views.length+' ADB captures, one vector batch, one authorized chat, automatic AI cast review, cast reload OK';
  });
}
