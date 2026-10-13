import { useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import { useBlocker } from 'react-router-dom';

export function useIoGuard(area = 'размещения') {
  const { modal } = App.useApp();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const allowed = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !allowed.current && (dirty || pending.current) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (pending.current) { blocker.reset(); return; }
    const dialog = modal.confirm({ title: 'Есть несохранённые изменения', content: `Перейти и потерять изменения ${area}?`, okText: 'Перейти без сохранения', cancelText: 'Остаться',
      onOk: () => { setDirty(false); blocker.proceed(); }, onCancel: () => blocker.reset() });
    return () => dialog.destroy();
  }, [blocker, modal, area]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (dirty || pending.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const begin = () => { pending.current = true; setBusy(true); };
  const end = () => { pending.current = false; setBusy(false); };
  const leave = (action: () => void, confirmation?: { title: string; content: string; okText: string; cancelText: string }) => {
    if (pending.current) return;
    const perform = () => { setDirty(false); allowed.current = true; action(); queueMicrotask(() => { allowed.current = false; }); };
    if (dirty) modal.confirm({ title: `Отменить изменения ${area}?`, content: 'Несохранённые поля будут потеряны.', okText: 'Отменить изменения', cancelText: 'Продолжить редактирование', ...confirmation, onOk: perform });
    else perform();
  };
  const complete = (action?: () => void) => { pending.current = false; setBusy(false); setDirty(false); allowed.current = true; action?.(); queueMicrotask(() => { allowed.current = false; }); };
  return { dirty, busy, setDirty, begin, end, leave, complete };
}
export type IoGuard = ReturnType<typeof useIoGuard>;
