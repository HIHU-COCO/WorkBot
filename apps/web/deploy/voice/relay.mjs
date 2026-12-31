import {createServer,get} from 'node:http';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';

const prefix = '/api/workbot/voice/';
const pcmMax = 62 * 32000; // 60 s plus recorder flush tolerance
const textMax = 100000;
const fail = status => Object.assign(new Error('voice request failed'), {status});
const send = (res,status,data) => {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
};

async function bounded(stream,max) {
  const parts=[];
  let size=0;
  for await (const chunk of stream) {
    if ((size+=chunk.length)>max) throw fail(413);
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

function wav(pcm) {
  if (pcm.length<4000 || pcm.length%2 || pcm.length>pcmMax) throw fail(400);
  const h=Buffer.alloc(44);
  h.write('RIFF');h.writeUInt32LE(pcm.length+36,4);h.write('WAVEfmt ',8);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);
  h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);
  h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);
  h.write('data',36);h.writeUInt32LE(pcm.length,40);
  return 'data:audio/wav;base64,'+Buffer.concat([h,pcm]).toString('base64');
}

function sentences(text) {
  if (typeof text!=='string' || !text.trim() || [...text].length>textMax) throw fail(400);
  const out=[];
  let current='';
  function flush() {
    if (/[\p{L}\p{N}]/u.test(current)) out.push(current.trim());
    current='';
  }
  for (const ch of text) {
    current+=ch;
    if (current.length>=(out.length?180:48) ||
        (/[。！？!?\n]/u.test(ch) && (!out.length||current.length>=90))) flush();
  }
  flush();
  if (!out.length) throw fail(400);
  return out;
}

export function createRelay({account,model}) {
  const active=new Set();
  const inUse={asr:0,tts:0};
  const server=createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const kind=req.url===prefix+'asr'?'asr':req.url===prefix+'tts'?'tts':null;
    const error=status=>send(res,status,{code:status===401?40100:status===429?42504:42500});
    if(!kind) return error(404);
    if(req.method!=='POST') return error(405);
    const key=req.headers['x-workbot-session'];
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(key)) return error(401);
    const mime=kind==='asr'?'application/octet-stream':'application/json';
    if(req.headers['content-type']?.split(';')[0]!==mime||req.headers['content-encoding']) return error(415);
    const max=kind==='asr'?pcmMax:640000;
    if(Number(req.headers['content-length'])>max) return error(413);
    const ctl=new AbortController();
    const {signal}=ctl;
    res.on('close',()=>ctl.abort());
    let lease;
    try {
      const uid=await account(key,signal);
      if (!uid) throw fail(401);
      const id=uid+':'+kind;
      if(active.has(id)||inUse[kind]>=(kind==='asr'?3:2)) throw fail(429);
      lease=id;
      active.add(id);inUse[kind]++;
      const raw=await bounded(req,max);
      signal.throwIfAborted();
      if(kind==='asr') {
        const body={model:'sensevoice-small-int8',input:{messages:[{role:'user',content:[{audio:wav(raw)}]}]}};
        const result=await model('asr',body,signal);
        const text=result.output?.text;
        if(typeof text!=='string') throw fail(502);
        return send(res,200,{text:text.trim()});
      }
      let input;
      try {input=JSON.parse(raw.toString('utf8'));} catch {throw fail(400);}
      const parts=sentences(input?.text);
      let checked=Date.now();
      for(let i=0;i<parts.length;i++){
        signal.throwIfAborted();
        if(Date.now()-checked>30000) {
          if (await account(key,signal)!==uid) throw fail(401);
          checked=Date.now();
        }
        const audio=await model('tts',{model:'kokoro-82m-v1.1-zh-int8',input:parts[i],voice:'default',response_format:'mp3',speed:1},signal);
        if(!audio.length) throw fail(502);
        if(!res.headersSent) res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});
        const event={index:i,total:parts.length,mimeType:'audio/mpeg',audioBase64:audio.toString('base64')};
        if(!res.write('event: audio\ndata: '+JSON.stringify(event)+'\n\n')) await once(res,'drain',{signal});
      }
      res.end('event: done\ndata: {}\n\n');
    } catch(e) {
      if(signal.aborted||res.destroyed) return;
      const status=e.status||502;
      if(!res.headersSent) error(status);
      else res.end('event: error\ndata: '+JSON.stringify({code:status===401?40100:42506})+'\n\n');
    } finally {
      if(lease){active.delete(lease);inUse[kind]--;}
    }
  });
  server.requestTimeout=20000;
  server.headersTimeout=10000;
  return server;
}

// Resolve deployment settings once, before listening. Never include their
// values in errors, since a misconfigured URL might contain a credential.
export function voiceConfig(env) {
  const endpoint = name => {
    const raw = env[name];
    const url = typeof raw === 'string' && URL.parse(raw);
    if (!url || url.protocol !== 'https:' || !/^https:\/\/[^/@]/i.test(raw)
        || url.username || url.password || /[\s\\?#]/.test(raw)) {
      throw new Error('Invalid ' + name);
    }
    return url.href;
  };
  const accountHost = env.WORKBOT_VOICE_ACCOUNT_HOST;
  if (typeof accountHost !== 'string' || !/^(?:[\w.-]+|\[[\da-f:]+\])(?::\d+)?$/i.test(accountHost)
      || !URL.parse('https://' + accountHost)) {
    throw new Error('Invalid WORKBOT_VOICE_ACCOUNT_HOST');
  }
  return {
    accountHost,
    asr: endpoint('WORKBOT_VOICE_ASR_URL'),
    tts: endpoint('WORKBOT_VOICE_TTS_URL'),
  };
}

// Only the local account service sees the WorkBot session. The two HTTPS
// endpoints receive their respective service credentials, never a session.
export function production(dir, env = process.env) {
  const config = voiceConfig(env);
  if (!dir) throw new Error('Missing voice credentials');
  const credential=name=>readFileSync(dir+'/'+name,'utf8').trim();
  const targets={
    asr:{url:config.asr,key:credential('asr')},
    tts:{url:config.tts,key:credential('tts')},
  };
  if (!Object.values(targets).every(target => /^[\x21-\x7e]+$/.test(target.key))) {
    throw new Error('Missing voice credentials or invalid key format');
  }
  return {
    async account(key,signal) {
      const response=await new Promise((resolve,reject)=>{
        get('http://127.0.0.1:14310/api/state',{
          headers:{Host:config.accountHost,Cookie:'wb_session='+key},
          signal:AbortSignal.any([signal,AbortSignal.timeout(4000)]),
        },resolve).on('error',reject);
      });
      if(response.statusCode!==200) {response.resume();throw fail(503);}
      const user=JSON.parse((await bounded(response,2097152)).toString('utf8')).user;
      return Number.isSafeInteger(user?.id)&&user.id>0?user.id:null;
    },
    async model(kind,body,signal) {
      const {url,key}=targets[kind];
      const result=await fetch(url,{method:'POST',redirect:'error',
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        signal:AbortSignal.any([signal,AbortSignal.timeout(kind==='asr'?45000:80000)]),body:JSON.stringify(body)});
      if(!result.ok) {await result.body?.cancel();throw fail(result.status===429?429:502);}
      const data=await bounded(result.body,kind==='asr'?1048576:8000000);
      if(kind==='asr')return JSON.parse(data.toString('utf8'));
      if(!result.headers.get('content-type')?.startsWith('audio/mpeg')) throw fail(502);
      return data;
    }
  };
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  createRelay(production(process.env.CREDENTIALS_DIRECTORY)).listen(14312,'127.0.0.1');
}
