import { Alert, Button, Empty, Spin } from 'antd';
import { workspaceError } from './api';
export function QueryError({ error, retry }: { error: unknown; retry: () => unknown }) {
  const details = workspaceError(error);
  return <Alert type="error" showIcon message={details.message} description={details.requestId && `Запрос: ${details.requestId}`} action={<Button onClick={() => { void retry(); }}>Повторить</Button>} />;
}
export function Loading() { return <div className="state-panel"><Spin aria-label="Загрузка" /></div>; }
export function NoData({ description }: { description: string }) { return <div className="state-panel"><Empty description={description} /></div>; }
