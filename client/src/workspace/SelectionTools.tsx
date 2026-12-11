import { useState } from 'react';
import { App, Button, Dropdown, Input, Modal, Select, Space } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { base, download } from './pilot';
import { useDraft } from './location';

type Props = {
  project: number;
  editable: boolean;
  rows: Array<{ id: number; revision: number }>;
  clear: () => void;
};

export function SelectionTools({ project, editable, rows, clear }: Props) {
  const cache = useQueryClient();
  const { message } = App.useApp();
  const [open, show] = useState(false);
  const [field, select] = useState('systemCode');
  const [value, set] = useState('');
  const [busy, saving] = useState(false);
  useDraft(open && !!value, busy);
  if (!rows.length) return null;
  const outsideLimit = rows.length > 500;

  async function apply() {
    if (!value.trim() || busy) return;
    saving(true);
    try {
      await apiClient.put(base(project) + 'batch', { rows, reference: { [field]: value.trim() } });
      message.success('Обновлено позиций · ' + rows.length);
      show(false);
      set('');
      clear();
      await cache.invalidateQueries({ queryKey: ['project', project] });
    } catch (error) {
      const response = (error as { response?: { data?: { message?: string } } }).response;
      message.error(response?.data?.message || 'Не удалось обновить выбранные устройства');
    } finally {
      saving(false);
    }
  }

  return (
    <>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'pdf', label: 'Опросный лист PDF' },
            { key: 'docx', label: 'Опросный лист Word' },
            ...(editable ? [{ key: 'edit', label: 'Изменить общее поле' }] : []),
          ],
          onClick: ({ key }) => {
            if (key === 'edit') return show(true);
            download(project, 'questionnaire', 'Опросный лист.' + key, {
              ids: rows.map((row) => row.id).join(','), format: key,
            }).catch(() => message.error('Не удалось сформировать опросный лист'));
          },
        }}
      >
        <Button disabled={outsideLimit}>{outsideLimit ? 'Выберите до 500 строк' : 'Выбрано · ' + rows.length}</Button>
      </Dropdown>
      <Modal
        open={open}
        title={'Изменить выбранные устройства · ' + rows.length}
        okText="Применить ко всем"
        cancelText="Отмена"
        onCancel={() => { if (!busy) { show(false); set(''); } }}
        confirmLoading={busy}
        okButtonProps={{ disabled: !value.trim() }}
        onOk={apply}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Select
            aria-label="Поле для изменения"
            style={{ width: '100%' }}
            value={field}
            disabled={busy}
            onChange={(key) => { select(key); set(''); }}
            options={[
              { value: 'systemCode', label: 'Код системы' },
              { value: 'parentSystem', label: 'Родительская система' },
              { value: 'plcType', label: 'Тип ПЛК' },
              { value: 'exVersion', label: 'Ex-исполнение' },
              { value: 'description', label: 'Описание' },
              { value: 'deviceType', label: 'Тип устройства' },
            ]}
          />
          <Input aria-label="Новое значение" placeholder="Новое значение" disabled={busy}
            value={value} onChange={(e) => set(e.target.value)} />
          Это значение заменит прежнее у всех выбранных позиций. Изменения попадут в историю карточек.
        </Space>
      </Modal>
    </>
  );
}
