import { signalRuleApplySchema, signalRulePolicySchema, signalRulesSchema } from '../src/contracts/signalRules';

describe('signal rule profile contract', () => {
  const rule = { id: 'pressure', name: 'Измерение давления', enabled: true, categories: ['kip'], conditions: [{ field: 'kip.connectionScheme', operator: 'equals', value: '4–20 мА' }], signals: [{ signalId: 7, count: 3 }] };
  it('accepts only typed engineering conditions and integer quantities', () => {
    expect(signalRulePolicySchema.parse({ rules: [rule], expectedUpdatedAt: null }).rules[0]).toMatchObject({ deviceTypes: [], signals: [{ signalId: 7, count: 3 }] });
    expect(signalRulesSchema.safeParse([{ ...rule, conditions: [{ field: 'kip.connectionScheme', operator: 'eval', value: 'return 1' }] }]).success).toBe(false);
    expect(signalRulesSchema.safeParse([{ ...rule, formula: 'return 1' }]).success).toBe(false);
    expect(signalRulesSchema.safeParse([{ ...rule, signals: [{ signalId: 7, count: 2.5 }] }]).success).toBe(false);
  });
  it('rejects duplicate rule IDs, repeated categories and ambiguous signal lists', () => {
    expect(signalRulesSchema.safeParse([rule, rule]).success).toBe(false);
    expect(signalRulesSchema.safeParse([{ ...rule, categories: ['kip', 'kip'] }]).success).toBe(false);
    expect(signalRulesSchema.safeParse([{ ...rule, signals: [] }]).success).toBe(false);
    expect(signalRulesSchema.safeParse([{ ...rule, signals: [...rule.signals, ...rule.signals] }]).success).toBe(false);
  });
  it('requires the preview token and a repeat-safe request key when applying', () => {
    expect(signalRuleApplySchema.safeParse({ deviceIds: [1] }).success).toBe(false);
    expect(signalRuleApplySchema.parse({ deviceIds: [1, 2], previewToken: 'a'.repeat(64), requestKey: '11111111-1111-4111-8111-111111111111' }).deviceIds).toEqual([1, 2]);
  });
});
