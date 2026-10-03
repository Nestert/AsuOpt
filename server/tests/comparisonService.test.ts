import path from 'path';
import { resolveDocumentStoragePath } from '../src/services/comparisonService';

describe('comparisonService storage paths', () => {
  it('resolves persisted upload-relative paths from the server root', () => {
    const resolved = resolveDocumentStoragePath('uploads/documents/1/v1_spec.pdf');

    expect(resolved).toBe(path.resolve(__dirname, '../uploads/documents/1/v1_spec.pdf'));
  });

  it('rejects absolute paths outside managed storage', () => {
    const absolutePath = path.resolve(__dirname, 'fixtures/spec.pdf');

    expect(() => resolveDocumentStoragePath(absolutePath)).toThrow();
  });
});
