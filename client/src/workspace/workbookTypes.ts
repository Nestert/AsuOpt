export type BookKind = 'auto' | 'list-kip' | 'list-zra' | 'p7' | 'kip' | 'zra' | 'signals';
export type BookOptions = {
  kind: BookKind;
  sheet?: string;
  header?: number;
  mapping?: Record<string, number>; // 1-based, 0 skips
  primary?: Record<number, string>;
};
export type BookInfo = BookOptions & {
  sheets: string[];
  columns: string[] | null;
  fields: Array<{key: string; label: string; required: boolean}> | null;
  hidden: number;
  examples: string[][] | null;
};
export type ImportChange = {
  key: string;
  tag: string;
  status: 'new' | 'update' | 'conflict' | 'missing' | 'rename' | 'removedSignal';
  details: string[];
  documents: string[];
  loops: number;
};
export type BookReport = {
  token: string;
  files: BookInfo[];
  sources: Array<{kind: BookKind; name: string; rows: number}>;
  problems: Array<{level: 'warning' | 'error' | 'info'; sheet: string; row: number; code: string; message: string}>;
  matches: Array<{kind: string; row: number; tag: string; aliases: string[]; match: string; owners: string[]; equipment: number; signals: number[]; extra: Record<string, string>}>;
  equipment: Array<{row: number; tag: string; name: string; parent: string; group: string; category: string; area: string; status: string}>;
  signals: Array<{row: number; owner: string; component: string; electrical: string; variable: string; type: string; cabinet: string; group: string; name: string}>;
  definitions: number;
  templates: Array<{row: number; group: string; name: string; type: string; component: string; suffix: string;
    template: string; unit: string; basis: string; description: string}>;
  groups: number;
  reserve: number;
  cabinets: Array<{name: string; io: number[]; reserved: number[]; modules: number[]; typical: number}>;
  changes: ImportChange[];
  history: Array<{id: number; recorded: string; actor: string; summary: string}>;
  applied: boolean;
};
