import type { BomLine } from '../contracts/bom';
import type { EstimatePriceImportRow } from '../contracts/estimateVariants';
import { estimatePriceSchema, type EstimatePrice } from '../contracts/projectEstimate';
import { ApiError } from '../errors/ApiError';
import { parseImportCsv } from './ImportFileParser';

const columns = ['key', 'unitMinor', 'currency', 'vat', 'date', 'source', 'conditions'] as const;
const maxRows = 1000;

export function estimatePriceCsv(csv: string, bom: ReadonlyMap<string, BomLine>, current: ReadonlyMap<string, EstimatePrice | null>, excluded: ReadonlySet<string>): EstimatePriceImportRow[] {
  if (Buffer.byteLength(csv, 'utf8') > 512 * 1024) throw new ApiError(413, 'ESTIMATE_PRICE_FILE_TOO_LARGE', 'Размер CSV превышает 512 КиБ');
  const [header, ...body] = parseImportCsv(csv, ';');
  const keys = header?.values.map(value => value.trim());
  if (!keys || header.errors.length || keys.length !== columns.length || new Set(keys).size !== columns.length || !columns.every(column => keys.includes(column))) {
    throw new ApiError(400, 'ESTIMATE_PRICE_COLUMNS', 'Нужны заголовки key;unitMinor;currency;vat;date;source;conditions');
  }
  const rows = body.filter(row => row.values.some(value => value.trim() !== ''));
  if (!rows.length || rows.length > maxRows) throw new ApiError(400, 'ESTIMATE_PRICE_ROW_LIMIT', 'В файле должна быть 1–1000 строк с ценами');
  const keyIndex = keys.indexOf('key'), counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.values[keyIndex]?.trim() ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map(row => {
    const raw = Object.fromEntries(keys.map((column, i) => [column, row.values[i]?.trim() ?? '']));
    const key = raw.key;
    const line = bom.get(key);
    const rowInfo = {
      row: row.rowNumber, key, name: line?.name ?? null,
      execution: line?.execution ?? null, before: current.get(key) ?? null,
    };
    const price = estimatePriceSchema.safeParse({
      unitMinor: /^\d+$/.test(raw.unitMinor) ? Number(raw.unitMinor) : undefined,
      currency: raw.currency, vat: raw.vat, date: raw.date, source: raw.source, conditions: raw.conditions,
    });
    const issue: EstimatePriceImportRow['issue'] = row.errors.length || row.values.length !== keys.length || !/^[a-f0-9]{64}$/.test(key)
      ? { code: 'INVALID_ROW', message: 'Проверьте число колонок и ключ строки спецификации' }
      : !price.success ? { code: 'INVALID_ROW', message: 'Некорректные поля цены: ' + [...new Set(price.error.issues.map(issue => issue.path.join('.')))].join(', ') }
      : (counts.get(key) ?? 0) > 1 ? { code: 'DUPLICATE_KEY', message: 'Ключ повторяется в файле' }
      : !line ? { code: 'UNKNOWN_KEY', message: 'Строки с таким ключом нет в спецификации проекта' }
      : excluded.has(key) ? { code: 'EXCLUDED_KEY', message: 'Строка исключена из этого варианта' }
      : null;
    return { ...rowInfo, price: price.success ? price.data : null, issue };
  });
}
