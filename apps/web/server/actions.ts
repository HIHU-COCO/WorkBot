import { Api, maxText, Reason, trialCredits, trialDays, welcomeCredits } from '../contract.ts';
import { derive, limiter, verify } from './security.ts';
import { digest, RequestError, type Store } from './store.ts';

export type Model = { endpoint: string; key: string; name: string };
const invalid = 'invalid';
function field(raw: unknown, max: number, password = false) {
  if (typeof raw !== 'string') throw new RequestError(invalid);
  const value = password ? raw : raw.trim();
  if (!value || value.length > max || (password && value.length < 10))
    throw new RequestError(invalid);
  return value;
}

async function generate(model: Model, text: string) {
  const response = await fetch(model.endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + model.key },
    body: JSON.stringify({
      model: model.name,
      messages: [{ role: 'user', content: text }],
      max_tokens: 1500,
    }),
  });
  if (!response.ok) throw Error();
  const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const output = data.choices?.[0]?.message?.content;
  if (typeof output !== 'string' || !output.trim()) throw Error();
  return output;
}

export function actions(store: Store, model?: Model) {
  const limit = limiter(),
    db = store.db;
  const running = new Set<number>();
  return async (
    path: string,
    body: Record<string, unknown>,
    key: string,
    ip: string,
    setCookie: (value: string) => void,
  ) => {
    limit(ip, 160);
    if (path === Api.login || path === Api.register) {
      limit('auth' + ip, 16);
      const email = field(body.email, 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError(invalid);
      const password = field(body.password, 128, true);
      let id: number;
      if (path === Api.register) {
        const name = field(body.name, 36);
        const hash = await derive(password);
        id = store.atomic(() => {
          const row = db
            .prepare('INSERT OR IGNORE INTO users(name,email,password,created) VALUES(?,?,?,?)')
            .run(name, email, hash, Date.now());
          if (!row.changes) throw new RequestError('duplicate', 409);
          const idx = Number(row.lastInsertRowid);
          store.adjust(idx, welcomeCredits, Reason.signup);
          return idx;
        });
      } else {
        const row = db.prepare('SELECT id,password FROM users WHERE email=?').get(email);
        await verify(password, row?.password as string | undefined);
        if (
          !row ||
          !db.prepare('SELECT id FROM users WHERE id=? AND password=?').get(row.id, row.password)
        )
          throw new RequestError('credentials', 401);
        id = Number(row.id);
      }
      setCookie(store.session(id, key));
      return { ok: true };
    }
    if (path === Api.logout) {
      db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(key));
      setCookie('');
      return { ok: true };
    }
    const user = store.owner(key);
    if (!user) throw new RequestError('unauthorized', 401);
    switch (path) {
      case Api.profile:
        db.prepare('UPDATE users SET name=? WHERE id=?').run(field(body.name, 36), user);
        break;
      case Api.password: {
        limit('password' + user, 8);
        const row = db.prepare('SELECT password FROM users WHERE id=?').get(user)!;
        await verify(field(body.current, 128, true), String(row.password));
        const hash = await derive(field(body.password, 128, true));
        store.atomic(() => {
          if (store.owner(key) !== user) throw new RequestError('unauthorized', 401);
          db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, user);
          db.prepare('DELETE FROM sessions WHERE owner=?').run(user);
          setCookie(store.session(user, key));
        });
        break;
      }
      case Api.draft: {
        const count = db.prepare('SELECT count(*) AS n FROM drafts WHERE owner=?').get(user)!;
        const cap = store.account(user).until > Date.now() ? 100 : 10;
        if (Number(count.n) >= cap) throw new RequestError('full');
        db.prepare('INSERT INTO drafts(owner,text,created) VALUES(?,?,?)').run(
          user,
          field(body.text, maxText),
          Date.now(),
        );
        break;
      }
      case Api.remove:
        if (
          !db.prepare('DELETE FROM drafts WHERE owner=? AND id=?').run(user, Number(body.id))
            .changes
        )
          throw new RequestError('missing', 404);
        break;
      case Api.trial:
        store.atomic(() => {
          if (!db.prepare('UPDATE users SET trial=1 WHERE id=? AND trial=0').run(user).changes)
            throw new RequestError('used', 409);
          store.adjust(user, trialCredits, Reason.trial, trialDays);
        });
        break;
      case Api.redeem: {
        limit('redeem' + user, 10);
        const hash = digest(field(body.code, 80).toUpperCase());
        store.atomic(() => {
          const row = db
            .prepare(
              'UPDATE codes SET redeemed=? WHERE hash=? AND redeemed IS NULL RETURNING credits,days',
            )
            .get(user, hash);
          if (!row) throw new RequestError('badCode');
          store.adjust(user, Number(row.credits), Reason.redeem, Number(row.days));
        });
        break;
      }
      case Api.run: {
        if (!model) throw new RequestError('noModel', 503);
        const text = field(body.text, maxText);
        if (running.has(user)) throw new RequestError('busy', 429);
        store.atomic(() => store.adjust(user, -1, Reason.model));
        running.add(user);
        try {
          return { output: await generate(model, text) };
        } catch {
          store.atomic(() => store.adjust(user, 1, Reason.refund));
          throw new RequestError('modelError', 502);
        } finally {
          running.delete(user);
        }
      }
      case Api.issue:
      case Api.visibility:
        if (!store.account(user).admin) throw new RequestError('forbidden', 403);
        if (path === Api.issue)
          return { code: store.issue(Number(body.credits), Number(body.days), user) };
        if (
          !db
            .prepare('UPDATE releases SET visible=? WHERE id=?')
            .run(Number(body.visible === true), Number(body.id)).changes
        )
          throw new RequestError('missing', 404);
        break;
      default:
        throw new RequestError('missing', 404);
    }
    return { ok: true };
  };
}
