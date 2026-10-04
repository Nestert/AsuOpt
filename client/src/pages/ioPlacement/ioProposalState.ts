import { ioProposalPreviewSchema, ioProposalApplySchema, type IoProposalApply } from '../../../../server/src/contracts/ioProposal';
import { proposalScopeSpec, readScopeUrl, scopeRecordKey } from './scopedUrlState';
export function ioProposalState(raw: URLSearchParams, project: number) {
  const restored = readScopeUrl(raw, project, proposalScopeSpec), url = restored.url, controller = url.get('ioProposalController'), ids = url.get('ioProposalIds'), partial = url.get('ioProposalPartial');
  const controllerId = controller?.toLowerCase() ?? undefined, instanceIds = ids ? ids.split(',').map(id => id.toLowerCase()) : [], allowPartial = partial === '1';
  const valid = !restored.issue && (controller === null || ioProposalPreviewSchema.shape.controllerId.safeParse(controller).success) && (ids === null || ioProposalPreviewSchema.shape.instanceIds.safeParse(instanceIds).success) && (partial === null || partial === '0' || partial === '1');
  return { controllerId, instanceIds, allowPartial, valid, stored: restored.stored, issue: restored.issue, input: ioProposalPreviewSchema.safeParse({ controllerId, instanceIds, allowPartial }) };
}
export function saveProposalRequest(project: number, body: IoProposalApply) {
  const validated = ioProposalApplySchema.parse(body);
  try { sessionStorage.setItem(scopeRecordKey(project, 'proposal-request', validated.requestKey), JSON.stringify(validated)); }
  catch { throw new Error('Не удалось сохранить запрос в этой вкладке. Применение не отправлено.'); }
}
export function readProposalRequest(project: number, key: string | null) {
  if (key === null) return { body: undefined, issue: undefined };
  try {
    const parsed = ioProposalApplySchema.parse(JSON.parse(sessionStorage.getItem(scopeRecordKey(project, 'proposal-request', key)) ?? 'null'));
    if (parsed.requestKey !== key.toLowerCase()) throw new Error('Key mismatch');
    return { body: parsed, issue: undefined };
  } catch { return { body: undefined, issue: 'Запрос применения недоступен в этой вкладке. Проверьте подключения и историю размещения перед новым подбором.' }; }
}
export function forgetProposalRequest(project: number, key: string) { try { sessionStorage.removeItem(scopeRecordKey(project, 'proposal-request', key)); } catch { /* a confirmed server result remains authoritative */ } }
