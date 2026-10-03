import { render,screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ComparisonReport from './ComparisonReport';
const report={status:'PARTIAL',warnings:['Скан без OCR'],reportJson:{pageCount:2,comparedPages:1,partialPages:0,unavailablePages:1,changedPages:1,diffs:[{page:1,status:'compared',changed:true,baseText:'30.09.2026\n24',targetText:'01.10.2026\n25',added:['25'],removed:['24'],reordered:false},{page:2,status:'unavailable',changed:null,baseText:'0001',targetText:'',added:[],removed:[],reordered:false}]}};
it('shows partial coverage and switches pages while preserving engineering numbers and dates',async()=>{
  const user=userEvent.setup();render(<ComparisonReport report={report}/>);expect(screen.getByText('Частичное сравнение')).toBeVisible();expect(screen.getByText('Скан без OCR')).toBeVisible();expect(screen.getByText('30.09.2026 24')).toBeVisible();
  await user.click(screen.getByRole('combobox',{name:'Страница сравнения'}));await user.click(screen.getByText('2 · неполное извлечение'));expect(screen.getByText('Текст этой страницы извлечён не полностью. Ниже показана только доступная часть.')).toBeVisible();expect(screen.getByText('0001')).toBeVisible();expect(screen.queryByText('Удалённые строки')).not.toBeInTheDocument();
});
it('does not certify historical reports lacking coverage metadata',()=>{
  render(<ComparisonReport report={{status:'DONE',reportJson:{diffs:[]},reportText:'Старый отчёт'}}/>);expect(screen.getByText('Сохранённый отчёт создан до проверки полноты извлечения. Статус не подтверждает, что весь текст PDF был сравнен.')).toBeVisible();expect(screen.getByText('Старый отчёт')).toBeVisible();
});
