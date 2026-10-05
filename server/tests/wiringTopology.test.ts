import { wiringTopology, wiringPath } from '../src/services/wiringTopology';
describe('physical graph without inferred continuity', () => {
  test('unknown endpoints stay independent across edges and do not connect disconnected parts', () => {
    const edges = [{ id: '01', fromPointId: 'A', toPointId: null }, { id: '02', fromPointId: null, toPointId: 'B' }, { id: '03', fromPointId: null, toPointId: null }], result = wiringTopology(edges);
    expect(result.components).toHaveLength(3); expect(result.missingEnds).toHaveLength(4);
    expect(result.components.every(component => !component.cyclic)).toBe(true); expect(wiringPath(edges, 'A', 'B')).toBeNull();
  });
  test('detects branches and cycle, returns a real undirected shortest path in stable order', () => {
    const edges = [{ id: '01', fromPointId: 'A', toPointId: 'B' }, { id: '02', fromPointId: 'B', toPointId: 'C' }, { id: '03', fromPointId: 'C', toPointId: 'A' }, { id: '04', fromPointId: 'B', toPointId: 'D' }], result = wiringTopology(edges);
    expect(result.components).toEqual([{ pointIds: ['A', 'B', 'C', 'D'], connectionIds: ['01', '02', '03', '04'], missingEnds: [], cyclic: true }]);
    expect(result.branches).toEqual([{ pointId: 'B', degree: 3 }]);
    expect(wiringPath(edges, 'D', 'A')).toEqual({ pointIds: ['D', 'B', 'A'], connectionIds: ['04', '01'] });
    expect(wiringPath([...edges].reverse(), 'D', 'A')).toEqual(wiringPath(edges, 'D', 'A'));
  });
  test('parallel physical edges and self loop remain distinct and form cycles', () => {
    expect(wiringTopology([{ id: '01', fromPointId: 'A', toPointId: 'B' }, { id: '02', fromPointId: 'B', toPointId: 'A' }]).components[0]).toMatchObject({ cyclic: true, connectionIds: ['01', '02'] });
    expect(wiringTopology([{ id: '01', fromPointId: 'A', toPointId: 'A' }]).components[0]).toMatchObject({ cyclic: true, pointIds: ['A'] });
  });
  test('rejects duplicate physical identity and handles an empty graph', () => {
    expect(() => wiringTopology([{ id: '01', fromPointId: 'A', toPointId: 'B' }, { id: '01', fromPointId: 'B', toPointId: 'C' }])).toThrow('Duplicate physical connection');
    expect(wiringTopology([])).toEqual({ components: [], branches: [], missingEnds: [] });
    expect(wiringPath([], 'A', 'A')).toBeNull();
  });
});
