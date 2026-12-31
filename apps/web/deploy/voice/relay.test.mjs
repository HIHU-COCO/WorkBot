import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {test} from 'vitest';
import {createRelay,production,voiceConfig} from './relay.mjs';

test('deployment specifies HTTPS targets and an account Host, never a remote account address', () => {
  const env = {
    WORKBOT_VOICE_ASR_URL: 'https://asr.example.com:8443/v1/recognize',
    WORKBOT_VOICE_TTS_URL: 'https://tts.example.com/v1/audio/speech',
    WORKBOT_VOICE_ACCOUNT_HOST: 'workbot.example.com:8443',
  };
  assert.deepEqual(voiceConfig(env), {
    asr: env.WORKBOT_VOICE_ASR_URL,
    tts: env.WORKBOT_VOICE_TTS_URL,
    accountHost: env.WORKBOT_VOICE_ACCOUNT_HOST,
  });
  for (const field of Object.keys(env)) {
    assert.throws(() => voiceConfig({...env, [field]: undefined}), /Invalid WORKBOT_VOICE_/);
  }
  for (const invalid of ['http://asr.example.com', 'https:///asr.example.com', 'https://user:pass@asr.example.com/',
    'https://asr.example.com/?token=test', 'https://asr.example.com/#part', '/relative']) {
    assert.throws(() => voiceConfig({...env, WORKBOT_VOICE_ASR_URL: invalid}),
      {message: 'Invalid WORKBOT_VOICE_ASR_URL'});
  }
  for (const invalid of ['https://example.com', 'user@example.com', 'example.com/path',
    'example.com\r\nFoo: bar', 'example.com:', 'example.com:99999']) {
    assert.throws(() => voiceConfig({...env, WORKBOT_VOICE_ACCOUNT_HOST: invalid}),
      {message: 'Invalid WORKBOT_VOICE_ACCOUNT_HOST'});
  }
  assert.throws(() => production(undefined, env), /Missing voice credentials/);
});

test('verified WorkBot session only; PCM to WAV; ordered MP3; no forwarding the session',async t=>{
 const session=randomBytes(32).toString('base64url');
 const calls=[];
 const relay=createRelay({
  account:async key=>key===session?41:null,
  model:async (kind,body)=>{
   assert.ok(!JSON.stringify(body).includes(session));
   calls.push(kind);
   if(kind==='asr'){
     assert.equal(body.model,'sensevoice-small-int8');
     const buf=Buffer.from(body.input.messages[0].content[0].audio.split(',')[1],'base64');
     assert.equal(buf.readUInt32LE(24),16000);assert.equal(buf.readUInt32LE(40),32000);
     assert.equal(buf.length,32044);assert.equal(buf.toString('ascii',0,4),'RIFF');
     return {output:{text:'你好。'}};
   }
   assert.equal(body.model,'kokoro-82m-v1.1-zh-int8');
   assert.equal(body.voice,'default');
   return Buffer.from('ID3'+body.input);
  }
 });
 relay.listen(0,'127.0.0.1');await once(relay,'listening');
 t.onTestFinished(() => relay[Symbol.asyncDispose]());
 const post=(path,body,key=session,extra={})=>fetch('http://127.0.0.1:'+relay.address().port+'/api/workbot/voice/'+path,{method:'POST',headers:{'content-type':path==='asr'?'application/octet-stream':'application/json','X-WorkBot-Session':key,...extra},body});
 const pcm=Buffer.alloc(32000,40);
 assert.equal((await post('asr',pcm,'',{cookie:'wb_session='+session})).status,401);
 assert.equal((await post('asr',pcm,'a'.repeat(43))).status,401);
 assert.equal((await post('asr',Buffer.alloc(1))).status,400);
 assert.equal((await post('asr',pcm,session,{'content-type':'text/plain'})).status,415);
 assert.equal((await post('tts','{"text":""}')).status,400);
 assert.equal((await post('asr?url=bad',pcm)).status,404);
 assert.deepEqual(calls,[]);
 assert.deepEqual(await (await post('asr',pcm)).json(),{text:'你好。'});
 const tts=await post('tts',JSON.stringify({text:'这是第一句话。'+'这是后续内容。'.repeat(15)}));
 const lines=(await tts.text()).split('\n\n').filter(Boolean);
 assert.match(lines[0],/event: audio/);assert.match(lines.at(-1),/event: done/);
 assert.ok(lines.length>=3);
 for(const [i,event] of lines.slice(0,-1).entries()){
   const data=JSON.parse(event.split('data: ')[1]);assert.equal(data.index,i);assert.equal(data.total,lines.length-1);
   assert.equal(data.mimeType,'audio/mpeg');
 }
});
