import { randomUUID } from 'crypto';
import type { Sequelize, Transaction } from 'sequelize';
import type { z } from 'zod';
import type { applyEstimatePricesSchema, createEstimateVariantSchema, EstimatePricePreview, EstimateVariantDto, EstimateVariantPage, EstimateVariantSummary, estimateVariantListSchema, updateEstimateVariantSchema } from '../contracts/estimateVariants';
import { projectEstimateSchema, type ProjectEstimateInput } from '../contracts/projectEstimate';
import { ApiError } from '../errors/ApiError';
import { engineeringHash, EngineeringOperations } from './EngineeringOperations';
import { estimatePriceCsv } from './EstimatePriceCsv';
import { ProjectBom } from './ProjectBom';
import { estimateProject } from './ProjectEstimate';

type Row = {
  id: string; project_id: number; name: string; version: number; content_json: string;
  created_by: number; updated_by: number; created_at: string; updated_at: string;
};
const summary = (row: Row): EstimateVariantSummary => ({
  id: row.id, projectId: row.project_id, name: row.name, version: row.version, createdBy: row.created_by, updatedBy: row.updated_by,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const detail = (row: Row): EstimateVariantDto => ({ ...summary(row), content: projectEstimateSchema.parse(JSON.parse(row.content_json)) });
const emptyFilter = { q: '' };

export class ProjectEstimateVariants {
  private readonly db: EngineeringOperations;
  private readonly bom: ProjectBom;
  constructor(database: Sequelize, bom = new ProjectBom(database)) { this.db = new EngineeringOperations(database); this.bom = bom; }

  private async row(projectId: number, id: string, transaction: Transaction) {
    const [row] = await this.db.select<Row>('SELECT * FROM project_estimate_variants WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'ESTIMATE_VARIANT_NOT_FOUND', 'Вариант сметы не найден в проекте');
    return row;
  }

  list(projectId: number, input: z.output<typeof estimateVariantListSchema>): Promise<EstimateVariantPage> {
    return this.db.read(projectId, async transaction => {
      const [{ total }] = await this.db.select<{ total: number }>('SELECT COUNT(*) total FROM project_estimate_variants WHERE project_id=:projectId', { projectId }, transaction);
      const rows = await this.db.select<Row>(`SELECT id,project_id,name,version,created_by,updated_by,created_at,updated_at FROM project_estimate_variants
        WHERE project_id=:projectId ORDER BY updated_at DESC,id LIMIT :limit OFFSET :offset`, { projectId, ...input }, transaction);
      return { items: rows.map(summary), total, ...input };
    });
  }
  detail(projectId: number, id: string) { return this.db.read(projectId, async transaction => detail(await this.row(projectId, id, transaction))); }

  private async checkContent(projectId: number, content: ProjectEstimateInput, transaction: Transaction) {
    const source = await this.bom.snapshot(projectId, emptyFilter, transaction);
    estimateProject(source.items, content);
  }
  private async overwrite(row: Row, content: ProjectEstimateInput, updatedBy: number, transaction: Transaction) {
    const { id, project_id: projectId } = row;
    const next = new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString();
    await this.db.execute(`UPDATE project_estimate_variants SET name=:name,content_json=:content,version=version+1,updated_by=:updatedBy,updated_at=:next
      WHERE id=:id AND project_id=:projectId`, { id, projectId, name: content.name, content: JSON.stringify(content), updatedBy, next }, transaction);
    return detail(await this.row(projectId, id, transaction));
  }

  create(projectId: number, input: z.output<typeof createEstimateVariantSchema>, actorId: number) {
    const receipt = { requestKey: input.requestKey, content: input.content, actorId };
    return this.db.repeatSafe(projectId, 'estimate-variant-create', receipt, { actorId }, async transaction => {
      const { content } = input;
      await this.checkContent(projectId, content, transaction);
      const id = randomUUID(), stamp = new Date().toISOString();
      await this.db.execute(`INSERT INTO project_estimate_variants(id,project_id,name,version,content_json,created_by,updated_by,created_at,updated_at)
        VALUES(:id,:projectId,:name,1,:content,:actorId,:actorId,:stamp,:stamp)`,
      { id, projectId, name: content.name, content: JSON.stringify(content), actorId, stamp }, transaction);
      return detail(await this.row(projectId, id, transaction));
    });
  }

  update(projectId: number, id: string, input: z.output<typeof updateEstimateVariantSchema>, actorId: number) {
    const receipt = { requestKey: input.requestKey, content: input.content, expectedVersion: input.expectedVersion, id, actorId };
    return this.db.repeatSafe(projectId, 'estimate-variant-update', receipt, { actorId }, async transaction => {
      const row = await this.row(projectId, id, transaction);
      if (row.version !== input.expectedVersion) throw new ApiError(409, 'ESTIMATE_VARIANT_STALE', 'Вариант сметы изменился. Загрузите актуальную версию');
      await this.checkContent(projectId, input.content, transaction);
      return this.overwrite(row, input.content, actorId, transaction);
    });
  }

  private async plan(variant: EstimateVariantDto, csv: string, actorId: number, transaction: Transaction): Promise<EstimatePricePreview> {
    const { projectId, id: variantId, version } = variant;
    const source = await this.bom.snapshot(projectId, emptyFilter, transaction), bom = new Map(source.items.map(row => [row.key, row]));
    const items = estimatePriceCsv(csv, bom, new Map(variant.content.materials.map(row => [row.key, row.price])), new Set(variant.content.excludedMaterials));
    const valid = items.every(row => row.issue === null);
    const previewToken = valid ? engineeringHash({ projectId, variantId, version, actorId, csv, rows: items.map(item => bom.get(item.key)) }) : null;
    return { variantId, version, items, valid, previewToken };
  }

  previewPrices(projectId: number, id: string, csv: string, actorId: number) {
    return this.db.read(projectId, async transaction => this.plan(detail(await this.row(projectId, id, transaction)), csv, actorId, transaction));
  }

  applyPrices(projectId: number, id: string, input: z.output<typeof applyEstimatePricesSchema>, actorId: number) {
    const receipt = { requestKey: input.requestKey, previewToken: input.previewToken, csvHash: engineeringHash(input.csv), id, actorId };
    return this.db.repeatSafe(projectId, 'estimate-prices-apply', receipt, { actorId }, async transaction => {
      const row = await this.row(projectId, id, transaction), variant = detail(row), preview = await this.plan(variant, input.csv, actorId, transaction);
      if (!preview.valid || preview.previewToken !== input.previewToken) throw new ApiError(409, 'ESTIMATE_PRICE_PREVIEW_STALE', 'Цены, вариант или затронутые позиции изменились. Повторите предпросмотр');
      const materials = new Map(variant.content.materials.map(item => [item.key, item]));
      for (const item of preview.items) {
        const previous = materials.get(item.key);
        materials.set(item.key, { key: item.key, price: item.price, reserveBasisPoints: previous?.reserveBasisPoints ?? 0, roundWhole: previous?.roundWhole ?? false });
      }
      const content = projectEstimateSchema.parse({ ...variant.content, materials: [...materials.values()] });
      return this.overwrite(row, content, actorId, transaction);
    });
  }
}
