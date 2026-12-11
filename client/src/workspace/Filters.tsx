import { Form, Input, Modal, Select } from 'antd';
import type { DeviceFiltersInterface as Filter } from '../interfaces/DeviceFilters';
import { categories, compare, DeviceRow, Facet, facets, readFilters, textFields, values } from './registry';

export default function Filters({
  rows,
  initial,
  apply,
  close,
}: {
  rows: DeviceRow[];
  initial: Filter;
  apply: (f: Filter) => void;
  close: () => void;
}) {
  const [form] = Form.useForm();
  return (
    <Modal
      title="Фильтры устройств"
      open
      width={760}
      onCancel={close}
      okText="Применить"
      onOk={() => form.submit()}
    >
      <Form
        layout="vertical"
        initialValues={initial}
        form={form}
        onFinish={(raw) => apply(readFilters(JSON.stringify(raw)))}
      >
        <div className="form-grid">
          {Object.entries(textFields).map(([key, label]) => (
            <Form.Item key={key} name={key} label={label}>
              <Input allowClear type={key.includes('At') ? 'date' : 'text'} />
            </Form.Item>
          ))}
          {(Object.keys(facets) as Facet[]).map((key) => {
            const counts = new Map<string, number>();
            rows.forEach((d) => values(d, key).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1)));
            const options = Array.from(counts.keys())
              .sort(compare)
              .map((value) => ({
                value,
                label:
                  (key === 'dataType' ? categories[value as keyof typeof categories] : value) +
                  ' (' +
                  counts.get(value) +
                  ')',
              }));
            return options.length || initial[key] ? (
              <Form.Item key={key} name={key} label={facets[key]}>
                <Select
                  mode="multiple"
                  allowClear
                  maxTagCount="responsive"
                  placeholder="Все"
                  optionFilterProp="label"
                  options={options}
                />
              </Form.Item>
            ) : null;
          })}
        </div>
      </Form>
    </Modal>
  );
}
