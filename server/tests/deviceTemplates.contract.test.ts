import { createTemplateSchema, designationRange, designationRangeSchema, templateCreateApplySchema, templateContentSchema, templateDesignationsSchema, templateUpdatePreviewSchema } from '../src/contracts/deviceTemplates';

describe('typed device template contract', () => {
  const content = { device: { deviceType: 'Датчик', dataCategory: 'kip' }, kip: { article: '00123' }, signals: [{ signalId: 7, count: 3 }] };
  it('preserves articles and leading zeros in a reviewed designation range', () => {
    expect(createTemplateSchema.parse({ name: ' Измерение давления ', content })).toMatchObject({ name: 'Измерение давления', content: { kip: { article: '00123' } } });
    expect(designationRange({ prefix: 'РТ-', start: '0008', end: '10', suffix: '-КИП' })).toEqual(['РТ-0008-КИП', 'РТ-0009-КИП', 'РТ-0010-КИП']);
    expect(designationRange({ start: '999999999998', end: '999999999999' })).toEqual(['999999999998', '999999999999']);
  });
  it('rejects inverted, excessive, malformed and excessively long ranges before generating them', () => {
    for (const input of [{ start: '9', end: '8' }, { start: '1', end: '501' }, { start: '1e3', end: '1001' }, { start: '0001', end: '3', padding: 2 }, { start: '1', end: '2', prefix: 'П'.repeat(200), suffix: 'К'.repeat(60) }]) expect(designationRangeSchema.safeParse(input).success).toBe(false);
    expect(designationRange({ start: '0000', end: '0499' })).toHaveLength(500);
  });
  it('rejects ambiguous duplicate designations after trimming', () => {
    expect(templateDesignationsSchema.safeParse(['0001', ' 0001 ']).success).toBe(false);
    expect(templateDesignationsSchema.parse(['0001', '0002'])).toEqual(['0001', '0002']);
  });
  it('cannot carry a project, identity or parent in a reusable device definition', () => {
    for (const field of ['id', 'projectId', 'posDesignation', 'parentDeviceReferenceId']) expect(templateContentSchema.safeParse({ ...content, device: { ...content.device, [field]: field === 'posDesignation' ? '0001' : 1 } }).success).toBe(false);
    expect(templateContentSchema.parse(content).device).not.toHaveProperty('systemCode');
  });
  it('rejects parameters of a different category and duplicate or invalid signal quantities', () => {
    expect(templateContentSchema.safeParse({ ...content, zra: {} }).success).toBe(false);
    expect(templateContentSchema.safeParse({ ...content, device: { ...content.device, dataCategory: 'unknown' } }).success).toBe(false);
    for (const signals of [[{ signalId: 7, count: 1 }, { signalId: 7, count: 2 }], [{ signalId: 7, count: 0 }], [{ signalId: 7, count: 1.5 }]]) expect(templateContentSchema.safeParse({ ...content, signals }).success).toBe(false);
  });
  it('distinguishes latest/pinned documents and rejects duplicate normalized links', () => {
    const link = { documentId: 5, versionId: null, role: 'passport' };
    expect(templateContentSchema.parse({ ...content, documents: [link, { ...link, versionId: 7 }] }).documents).toHaveLength(2);
    expect(templateContentSchema.safeParse({ ...content, documents: [link, { ...link, page: null }] }).success).toBe(false);
  });
  it('requires a verified preview and idempotency key; default update protects edited values', () => {
    expect(templateCreateApplySchema.safeParse({ versionId: 2, designations: ['0001'] }).success).toBe(false);
    expect(templateUpdatePreviewSchema.parse({ versionId: 2, deviceIds: [1] })).toMatchObject({ preserveEditedParameters: true, clearPreviousParameters: false });
    expect(templateUpdatePreviewSchema.safeParse({ versionId: 2, deviceIds: [1, 1] }).success).toBe(false);
  });
});
