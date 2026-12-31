import { useEffect, useState } from 'react';

import FirstRunLoginIntroduction from './FirstRunLoginIntroduction';

/** Main window only. Repeated requests preserve the open form and its contents. */
export default function WorkBotLoginHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => window.electron.auth.onWorkBotLoginRequested(() => setOpen(true)), []);
  return open ? <FirstRunLoginIntroduction onDismiss={() => setOpen(false)} /> : null;
}
