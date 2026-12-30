import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { Platform } from '../contract.ts';
import { dataDir, Store, token } from './store.ts';

const store = new Store(dataDir);
const [cmd, first, second, file, zh, en] = process.argv.slice(2);
try {
  if (cmd === 'grant' || cmd === 'revoke') {
    let email = first;
    if (!email) {
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try {
        email = await input.question('Registered WorkBot web email: ');
      } finally {
        input.close();
      }
    }
    const row = store.db
      .prepare('UPDATE users SET admin=? WHERE email=?')
      .run(Number(cmd === 'grant'), email.trim().toLowerCase());
    if (!row.changes) throw Error('Register this email first');
    console.log('Updated administrator privileges for', email);
  } else if (cmd === 'issue') {
    console.log(store.issue(Number(first), Number(second || 0), null));
  } else if (cmd === 'publish') {
    if (
      !Object.hasOwn(Platform, second) ||
      !/^\d+(?:\.\d+){1,3}(?:-[\w.]+)?$/.test(first) ||
      !file?.toLowerCase().endsWith(second === 'win' ? '.exe' : '.dmg') ||
      !zh ||
      !en
    )
      throw Error('Invalid release arguments');
    const temp = join(store.files, token() + '.tmp');
    try {
      copyFileSync(file, temp);
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(temp)) hash.update(chunk);
      const sha = hash.digest('hex');
      const size = statSync(temp).size;
      if (!size) throw Error('Empty file');
      const output = join(store.files, sha);
      if (!existsSync(output)) renameSync(temp, output);
      store.db
        .prepare(
          'INSERT INTO releases(version,platform,size,sha,zh,en,created) VALUES(?,?,?,?,?,?,?)',
        )
        .run(first, second, size, sha, zh, en, Date.now());
      console.log('Published locally', basename(file), sha);
    } finally {
      if (existsSync(temp)) unlinkSync(temp);
    }
  } else {
    throw Error(
      'Use grant <email> | revoke <email> | issue <credits> [days] | publish <version> win|arm|intel <file> <zh> <en>',
    );
  }
} finally {
  store.db.close();
}
