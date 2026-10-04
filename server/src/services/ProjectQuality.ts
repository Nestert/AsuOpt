import { createHash, randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { defaultQualityRules, qualityRulesSchema, qualityExclusionSchema, qualityFieldLabels, QualityIssue, QualityPolicy, QualityReport, QualityRule } from '../contracts/quality';
import { ProjectDeviceReader, ProjectExportSnapshot } from './ProjectDeviceReader';

type PolicyRow = { rules_json: string; updated_at: string };
type Exclusion = { device_id: number; rule_id: string; reason: string };
type Link = { device_id: number; document_id: number; version_id: number | null; role: string; page: number | null };
type Device = ProjectExportSnapshot['devices'][number];
const missing = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && !value.trim());

export class ProjectQuality {
  constructor(private readonly database: Sequelize) {}
  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) {
    return this.database.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
  }
  private async project(projectId: number, transaction: Transaction, writable = false) {
    const [project] = await this.select<{ status: string }>('SELECT status FROM projects WHERE id=:projectId', { projectId }, transaction);
    if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    if (writable && project.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
  }
  private async readPolicy(projectId: number, transaction: Transaction): Promise<QualityPolicy> {
    const [row] = await this.select<PolicyRow>('SELECT rules_json,updated_at FROM project_quality_policies WHERE project_id=:projectId', { projectId }, transaction);
    return row ? { rules: JSON.parse(row.rules_json) as QualityRule[], updatedAt: row.updated_at } : { rules: defaultQualityRules.map(rule => ({ ...rule, categories: [...rule.categories], deviceTypes: [] })), updatedAt: null };
  }
  async policy(projectId: number) {
    return this.database.transaction(async transaction => { await this.project(projectId, transaction); return this.readPolicy(projectId, transaction); });
  }
  async savePolicy(projectId: number, rules: QualityRule[], expected: string | null, actorId: number) {
    rules=qualityRulesSchema.parse(rules);
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      await this.project(projectId, transaction, true);
      const previous = await this.readPolicy(projectId, transaction);
      if (previous.updatedAt !== expected) throw new ApiError(409, 'QUALITY_POLICY_CHANGED', 'Правила изменены другим запросом. Обновите их перед сохранением');
      const stamp = new Date(Math.max(Date.now(), (Date.parse(previous.updatedAt ?? '') || 0) + 1)).toISOString();
      await this.database.query(`INSERT INTO project_quality_policies(project_id,rules_json,updated_by,updated_at) VALUES(:projectId,:rules,:actorId,:stamp)
        ON CONFLICT(project_id) DO UPDATE SET rules_json=excluded.rules_json,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      { replacements: { projectId, rules: JSON.stringify(rules), actorId, stamp }, transaction });
      return { rules, updatedAt: stamp };
    });
  }
  private value(row: Device, field: string): unknown {
    const [scope, key] = field.split('.') as ['device' | 'kip' | 'zra', string];
    return (row[scope] as Record<string, unknown> | null)?.[key];
  }
  private problem(rule: QualityRule, row: Device, hasDocuments: boolean): string | null {
    if (rule.kind === 'category_known') return row.device.dataCategory === 'unknown' ? 'Категория устройства не определена' : null;
    if (rule.kind === 'signals_required') return Object.values(row.device.signalCounts).every(count => count === 0) ? 'Нет назначенных сигналов с ненулевым количеством' : null;
    if (rule.kind === 'documents_required') return hasDocuments ? null : 'Нет связанной документации';
    const scope = rule.field.split('.')[0];
    if (scope !== 'device' && scope !== row.device.dataCategory) return null;
    if (rule.kind === 'required_field') return missing(this.value(row, rule.field)) ? `Не заполнено: ${qualityFieldLabels[rule.field]}` : null;
    const otherScope = rule.otherField.split('.')[0];
    if (otherScope !== 'device' && otherScope !== row.device.dataCategory) return null;
    const left = this.value(row, rule.field), right = this.value(row, rule.otherField);
    if (missing(left) && missing(right)) return null;
    return String(left ?? '').trim() === String(right ?? '').trim() ? null : `Не совпадают: ${qualityFieldLabels[rule.field]} и ${qualityFieldLabels[rule.otherField]}`;
  }
  private async evaluate(projectId: number, transaction: Transaction): Promise<QualityReport> {
    await this.project(projectId, transaction);
    const snapshot = await new ProjectDeviceReader(this.database).exportSnapshot(projectId, { mode: 'all' }, transaction);
    const policy = await this.readPolicy(projectId, transaction);
    const exclusions = await this.select<Exclusion>('SELECT device_id,rule_id,reason FROM project_quality_exclusions WHERE project_id=:projectId ORDER BY device_id,rule_id', { projectId }, transaction);
    const links = await this.select<Link>('SELECT device_id,document_id,version_id,role,page FROM device_document_links WHERE project_id=:projectId ORDER BY id', { projectId }, transaction);
    const reasons = new Map(exclusions.map(row => [`${row.device_id}:${row.rule_id}`, row.reason]));
    const linked = new Set(links.map(row => row.device_id)), issues: QualityIssue[] = [], checked = new Set<number>();
    const rules = policy.rules.filter(rule => rule.enabled);
    for (const row of snapshot.devices) {
      for (const rule of rules) {
        if (!rule.categories.includes(row.device.dataCategory) || (rule.deviceTypes.length && !rule.deviceTypes.includes(row.device.deviceType))) continue;
        // Parameter-only rules do not assert completeness for other categories.
        if ('field' in rule && !rule.field.startsWith('device.') && !rule.field.startsWith(`${row.device.dataCategory}.`)) continue;
        checked.add(row.device.id);
        const message = this.problem(rule, row, linked.has(row.device.id));
        if (!message) continue;
        const reason = reasons.get(`${row.device.id}:${rule.id}`) ?? null;
        issues.push({ deviceId: row.device.id, designation: row.device.posDesignation, ruleId: rule.id, ruleName: rule.name, severity: rule.severity, message, excluded: reason !== null, exclusionReason: reason });
      }
    }
    const active = issues.filter(issue => !issue.excluded);
    return {
      projectId, checkedAt: new Date().toISOString(), fingerprint: createHash('sha256').update(JSON.stringify({ snapshot, policy, exclusions, links })).digest('hex'),
      policyUpdatedAt: policy.updatedAt, devices: snapshot.devices.length, checkedDevices: checked.size,
      devicesWithIssues: new Set(active.map(issue => issue.deviceId)).size,
      errors: active.filter(issue => issue.severity === 'error').length, warnings: active.filter(issue => issue.severity === 'warning').length,
      exclusions: issues.length - active.length, issues, total: issues.length, limit: issues.length, offset: 0, enabledRules: rules.length,
    };
  }
  async report(projectId: number, limit = 25, offset = 0, severity?: 'error' | 'warning', showExcluded = true) {
    return this.database.transaction(async transaction => {
      const report = await this.evaluate(projectId, transaction);
      const issues = report.issues.filter(issue => (!severity || issue.severity === severity) && (showExcluded || !issue.excluded));
      return { ...report, issues: issues.slice(offset, offset + limit), total: issues.length, limit, offset };
    });
  }
  async fullReport(projectId: number) { return this.database.transaction(transaction => this.evaluate(projectId, transaction)); }
  async saveRun(projectId: number, actorId: number) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      await this.project(projectId, transaction, true);
      const report = await this.evaluate(projectId, transaction), id = randomUUID();
      await this.database.query('INSERT INTO project_quality_runs(id,project_id,fingerprint,report_json,created_by,created_at) VALUES(:id,:projectId,:fingerprint,:report,:actorId,:stamp)',
        { replacements: { id, projectId, fingerprint: report.fingerprint, report: JSON.stringify(report), actorId, stamp: report.checkedAt }, transaction });
      return { id, report };
    });
  }
  async exclude(projectId: number, deviceId: number, ruleId: string, reason: string | null, actorId: number) {
    if(reason!==null)reason=qualityExclusionSchema.parse({ruleId,reason}).reason;
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      await this.project(projectId, transaction, true);
      const device = await this.select('SELECT id FROM device_references WHERE id=:deviceId AND project_id=:projectId', { projectId, deviceId }, transaction);
      if (!device.length) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Устройство не найдено в проекте');
      const policy = await this.readPolicy(projectId, transaction);
      if (!policy.rules.some(rule => rule.id === ruleId)) throw new ApiError(404, 'QUALITY_RULE_NOT_FOUND', 'Правило не найдено');
      if (reason === null) await this.database.query('DELETE FROM project_quality_exclusions WHERE project_id=:projectId AND device_id=:deviceId AND rule_id=:ruleId', { replacements: { projectId, deviceId, ruleId }, transaction });
      else await this.database.query(`INSERT INTO project_quality_exclusions(project_id,device_id,rule_id,reason,created_by,created_at) VALUES(:projectId,:deviceId,:ruleId,:reason,:actorId,:stamp)
        ON CONFLICT(project_id,device_id,rule_id) DO UPDATE SET reason=excluded.reason,created_by=excluded.created_by,created_at=excluded.created_at`,
      { replacements: { projectId, deviceId, ruleId, reason, actorId, stamp: new Date().toISOString() }, transaction });
    });
  }
}
