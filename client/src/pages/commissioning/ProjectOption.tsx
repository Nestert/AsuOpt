import { useDeferredValue, useState } from 'react';
import { Button, Select } from 'antd';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { Page } from '../../../../server/src/contracts/devices';
import { QueryError } from '../../workspace/QueryState';

export type Option<T> = { value: T; label: string; disabled?: boolean };
type Props<T> = {
  id?: string;
  value?: T | null;
  onChange?: (value: T | null, option?: Option<T>) => void;
  queryKey: readonly unknown[];
  load: (q: string, limit: number, offset: number, signal: AbortSignal) => Promise<Page<Option<T>>>;
  initial?: Option<T>;
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  label?: string;
};

export function ProjectOption<T extends string | number>({
  id, value, onChange, queryKey, load, initial, placeholder, disabled, searchable = false, label,
}: Props<T>) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Option<T>>();
  const q = useDeferredValue(search.trim().slice(0, 255));
  const pages = useInfiniteQuery({
    queryKey: [...queryKey, q], initialPageParam: 0, enabled: open && !disabled,
    queryFn: ({ pageParam, signal }) => load(q, 50, pageParam, signal),
    getNextPageParam: page => page.items.length && page.offset + page.items.length < page.total
      ? page.offset + page.items.length : undefined,
  });
  const options = new Map<T, Option<T>>();
  if (initial?.value === value && initial) options.set(initial.value, initial);
  if (selected?.value === value && selected) options.set(selected.value, selected);
  for (const page of pages.data?.pages ?? []) {
    for (const option of page.items) options.set(option.value, option);
  }
  return <>
    <Select<T, Option<T>> id={id} aria-label={label} value={value ?? undefined} options={[...options.values()]}
      placeholder={placeholder} disabled={disabled} allowClear showSearch={searchable} filterOption={false}
      onDropdownVisibleChange={next => { setOpen(next); if (!next) setSearch(''); }} onSearch={searchable ? setSearch : undefined}
      loading={pages.isFetching}
      onChange={(next, option) => {
        const chosen = Array.isArray(option) ? undefined : option;
        setSelected(chosen);
        onChange?.(next ?? null, chosen);
      }}
      notFoundContent={pages.isFetching ? 'Загрузка…' : pages.isError ? 'Ошибка загрузки' : 'Вариантов нет'}
      dropdownRender={menu => <>{menu}{pages.hasNextPage && <Button type="link" loading={pages.isFetchingNextPage}
        onMouseDown={event => event.preventDefault()} onClick={() => { void pages.fetchNextPage(); }}>Ещё варианты</Button>}</>}
    />
    {pages.isError && <QueryError error={pages.error} retry={pages.refetch} />}
  </>;
}

export function mapOptions<T, V>(page: Page<T>, map: (entry: T) => Option<V>): Page<Option<V>> {
  return { ...page, items: page.items.map(map) };
}
