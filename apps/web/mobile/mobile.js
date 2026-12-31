'use strict';
const el = id => document.getElementById(id);
const visible = (id, on) => { el(id).hidden = !on; };
const say = message => { el('notice').textContent = message; visible('notice', Boolean(message)); };
let code = /^#([0-9]{8})$/.exec(location.hash)?.[1];
if (location.hash) history.replaceState(null, '', location.pathname);
if (navigator.userAgent.includes('WorkBotMobile/')) document.documentElement.classList.add('native');

let pairing, account, phase, timer, sending, pending, selected = '', last = '', connected = false, generation = 0;
let tasks = [];
const input = el('prompt');
const submit = el('composer').querySelector('button');
const labels = { running: '正在执行', completed: '已完成', idle: '等待输入', error: '请在电脑上查看错误' };

async function request(path, body) {
  const stop = new AbortController();
  const timeout = setTimeout(() => stop.abort(), 12000);
  try {
    const res = await fetch('../api/' + path, {
      method: body ? 'POST' : 'GET', signal: stop.signal, cache: 'no-store', redirect: 'error',
      credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-WorkBot': '1' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error('Request failed'), { status: res.status });
    return await res.json();
  } finally { clearTimeout(timeout); }
}
const phone = (action, fields) => request('mobile/phone', { action, pairing, ...fields });

function view(next) {
  phase = next;
  visible('menu', !!account);
  visible('entry', next !== 'work');
  for (const id of ['login', 'join', 'waiting', 'work']) visible(id, next === id);
  el('presence').textContent = next === 'work' ? (connected ? '电脑在线' : '正在重连') :
    next === 'waiting' ? '等待确认' : next === 'join' ? '尚未连接' : '手机端';
  el('presence').classList.toggle('online', next === 'work' && connected);
}
function reset() {
  generation++;
  clearTimeout(timer);
  pairing = undefined;
  tasks = [];
  selected = last = '';
  connected = false;
  pending = sending = undefined;
  el('messages').replaceChildren();
  el('sheet').close();
  el('actions').replaceChildren();
  el('check').textContent = '';
  el('code').value = input.value = '';
  view(account ? 'join' : 'login');
}
function fail(err) {
  if (err.status === 401) {
    account = null;
    reset();
    say('登录已失效，请重新登录。');
  } else if (err.status === 410) {
    reset();
    say('连接已结束，请在电脑上重新开启连接。');
  } else if (err.status === 429) say('操作过于频繁或已达到本次连接的任务上限，请稍后再试。');
  else say('连接暂时不可用，请检查网络和电脑上的 WorkBot。');
}
function dialog(title, message, options) {
  el('sheetTitle').textContent = title;
  const body = el('actions');
  body.replaceChildren();
  if (message) {
    const p = document.createElement('p');
    p.textContent = message;
    body.append(p);
  }
  for (const [label, action, cls] of options) {
    const item = document.createElement('button');
    item.textContent = label;
    if (cls) item.className = cls;
    item.onclick = () => { el('sheet').close(); action(); };
    body.append(item);
  }
  el('sheet').showModal();
}
function draw() {
  const task = tasks.find(t => t.id === selected);
  const messages = task?.messages || [];
  const next = JSON.stringify([selected, messages]);
  const thread = el('thread');
  const keepBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 100;
  el('title').textContent = task?.title || '新建任务';
  visible('start', !task && !pending);
  if (next !== last) {
    const list = el('messages');
    list.replaceChildren();
    for (const message of messages) {
      const article = document.createElement('article');
      article.className = message.role;
      article.textContent = message.text;
      list.append(article);
    }
    if (task && !messages.length) {
      const note = document.createElement('p');
      note.textContent = '本轮暂无可显示的文字，可在电脑上查看完整记录。';
      list.append(note);
    }
    last = next;
    if (keepBottom || messages.length < 3) thread.scrollTop = thread.scrollHeight;
  }
  const running = task?.status === 'running';
  el('progress').textContent = !connected ? '正在重新连接电脑…' : pending ?
    (pending.unknown ? '正在核实是否送达，请勿重复发送。' : '等待电脑接收…') :
    running ? '电脑正在执行，涉及权限的操作请在电脑上确认。' : (labels[task?.status] || '');
  input.placeholder = task ? '继续对话…' : '给电脑发送任务…';
  input.disabled = !!pending;
  submit.disabled = !connected || !input.value.trim() || !!pending || running || !!sending;
  el('new').disabled = el('list').disabled = !!pending;
}

async function poll() {
  clearTimeout(timer);
  const epoch = generation;
  try {
    const info = await phone('status');
    if (epoch !== generation) return;
    if (pairing && info.pairing !== pairing) return fail({ status: 410 });
    pairing = info.pairing;
    if (info.approved) {
      connected = info.online;
      tasks = info.tasks;
      if (pending && info.receipt?.id === pending.id) {
        const receipt = info.receipt;
        if (receipt.task) {
          selected = receipt.task;
          input.value = '';
          last = '';
          say('');
        } else say('电脑未能启动任务。请确认电脑空闲，且已配置工作目录和模型。');
        pending = undefined;
      } else if (pending?.unknown && !info.pending && Date.now() - pending.time > 16000) {
        say('未确认送达，请先查看电脑任务记录。');
        pending = undefined;
      } else if (!connected) say('');
      view('work');
      draw();
    } else {
      el('check').textContent = info.check;
      view('waiting');
    }
  } catch (err) {
    if (epoch !== generation) return;
    if (err.status === 410 && phase === 'join') return;
    if (err.status === 401 || err.status === 410) return fail(err);
    connected = false;
    if (phase === 'work') { view('work'); draw(); }
    else fail(err);
  }
  if (epoch === generation && (phase === 'waiting' || phase === 'work')) {
    timer = setTimeout(poll, document.hidden ? 12000 : phase === 'waiting' || pending ? 1350 : 2650);
  }
}

async function pair() {
  const value = el('code').value;
  if (!/^[0-9]{8}$/.test(value)) return;
  const button = el('join').querySelector('button');
  button.disabled = true;
  say('');
  try {
    const response = await phone('join', { code: value });
    generation++;
    pairing = response.pairing;
    el('check').textContent = response.check;
    el('code').value = '';
    view('waiting');
    void poll();
  } catch (err) {
    if (err.status === 404) say('配对码已失效或账号不一致。请检查电脑上的账号并重新获取配对码。');
    else fail(err);
  } finally { button.disabled = false; }
}

async function ready() {
  view('join');
  if (code && !el('code').value) {
    el('code').value = code;
    code = '';
    await pair();
  } else await poll();
}
async function init() {
  try {
    account = (await request('state')).user;
    if (account) await ready();
    else view('login');
  } catch (err) { view('login'); fail(err); }
}
el('login').onsubmit = async event => {
  event.preventDefault();
  if (sending) return;
  const button = event.target.querySelector('button');
  sending = button.disabled = true;
  say('');
  try {
    await request('login', { email: el('email').value.trim(), password: el('password').value });
    el('password').value = '';
    account = (await request('state')).user;
    if (!account) throw new Error('Session unavailable');
    await ready();
  } catch (err) {
    if (err.status === 401 || err.status === 400) say('邮箱或密码不正确，请核对后重试。');
    else if (err.status === 403) say('请使用个人 WorkBot 账号。');
    else fail(err);
  } finally { sending = button.disabled = false; }
};
el('join').onsubmit = event => { event.preventDefault(); void pair(); };
el('code').oninput = e => { e.target.value = e.target.value.replace(/[^0-9]/g, ''); };
el('dismiss').onclick = () => el('sheet').close();
const help = () => dialog('添加到主屏幕', 'iPhone 请在 Safari 中点分享，选择「添加到主屏幕」。安卓请在浏览器菜单中选择「添加到主屏幕」或「安装应用」。', []);
el('install').onclick = help;
async function leave() {
  try { await phone('leave'); reset(); say('已断开，已启动的任务会在电脑上继续。'); }
  catch (err) { fail(err); }
}
el('cancel').onclick = leave;
el('menu').onclick = () => dialog('账号与连接', account.email || account.name, [
  ...(phase === 'join' ? [] : [['断开电脑连接', leave]]),
  ...(!document.documentElement.classList.contains('native') ? [['添加到主屏幕', help]] : []),
  ['退出登录', async () => {
    try {
      if (phase !== 'join') await phone('leave').catch(() => {});
      await request('logout', {});
      account = null;
      reset();
      say('');
    } catch (err) { fail(err); }
  }, 'danger'],
]);
function openTask(id, confirmed = false) {
  if (pending) return;
  if (!confirmed && input.value.trim()) {
    return dialog('切换任务', '切换后会清空未发送的内容。', [['放弃草稿并切换', () => openTask(id, true), 'danger']]);
  }
  selected = id;
  input.value = '';
  last = '';
  say('');
  draw();
  el('thread').scrollTop = el('thread').scrollHeight;
}
el('new').onclick = () => openTask('');
el('list').onclick = () => dialog('本次连接的任务', tasks.length ? '只显示本次从手机发起的任务。' : '还没有任务。发送第一条消息即可创建。', [
  ...tasks.map(t => [t.title || '未命名任务', () => openTask(t.id)]),
  ['新建任务', () => openTask('')],
]);
el('examples').onclick = e => {
  if (e.target.tagName !== 'BUTTON') return;
  input.value = e.target.textContent;
  draw();
  input.focus();
};
input.oninput = draw;
el('composer').onsubmit = async event => {
  event.preventDefault();
  if (submit.disabled || pending || !input.value.trim()) return;
  const epoch = ++generation;
  const command = { id: crypto.randomUUID(), task: selected, prompt: input.value.trim() };
  pending = { id: command.id, time: Date.now() };
  say('');
  draw();
  try { await phone('send', command); }
  catch (err) {
    if (epoch !== generation) return;
    if (!pending || pending.id !== command.id) return;
    if (!err.status) pending.unknown = true;
    else {
      pending = undefined;
      if (err.status === 409) say('电脑暂时忙碌，稍后再试。');
      else fail(err);
    }
  }
  if (epoch === generation) await poll();
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (phase === 'work' || phase === 'waiting')) void poll();
});
void init();
