import { ComparisonResult, PageDiff, PdfExtract } from '../contracts/documents';
const normalize = (text: string) => text.replace(/\r\n?/g,'\n').split('\n').map((line)=>line.replace(/[ \t]+/g,' ').trim()).filter(Boolean).join('\n');
function subtract(left: string[], right: string[]): string[] {
  const counts=new Map<string,number>(); for (const line of right) counts.set(line,(counts.get(line)??0)+1);
  return left.filter((line)=>{ const count=counts.get(line)??0; if (count) { counts.set(line,count-1); return false; } return true; });
}
/** Preserve dates, numbers, revisions and duplicate lines. A missing extract
 * is not a removed page; only known page counts prove page addition/removal. */
export function comparePdfExtracts(base: PdfExtract, target: PdfExtract, baseVersion: number, targetVersion: number): ComparisonResult {
  const warnings=[...base.warnings.map(w=>`Базовая версия: ${w}`),...target.warnings.map(w=>`Новая версия: ${w}`)];
  if (base.error) warnings.push(`Базовая версия: ${base.error}`); if (target.error) warnings.push(`Новая версия: ${target.error}`);
  const diffs: PageDiff[]=[], count=Math.max(base.pageCount,target.pageCount);
  const basePages=new Map(base.pages.map(page=>[page.page,page])),targetPages=new Map(target.pages.map(page=>[page.page,page]));
  const trustworthy = (extract: PdfExtract, pages: Map<number,PdfExtract['pages'][number]>, page: number) => {
    const entry=pages.get(page); return extract.available && (page>extract.pageCount || (!!entry && !entry.error && !entry.isScanned && !entry.hasImages));
  };
  for (let page=1;page<=count;page++) {
    const b=basePages.get(page),t=targetPages.get(page),baseText=normalize(b?.text??''),targetText=normalize(t?.text??'');
    if (!trustworthy(base,basePages,page)||!trustworthy(target,targetPages,page)) { diffs.push({page,status:baseText&&targetText?'partial':'unavailable',changed:null,baseText,targetText,added:[],removed:[],reordered:false}); warnings.push(`Страница ${page}: полное текстовое сравнение недоступно. OCR не выполнялся.`); continue; }
    const baseLines=baseText?baseText.split('\n'):[], targetLines=targetText?targetText.split('\n'):[];
    const added=subtract(targetLines,baseLines),removed=subtract(baseLines,targetLines),changed=baseText!==targetText || !b || !t;
    diffs.push({page,status:!b?'added':!t?'removed':'compared',changed,baseText,targetText,added,removed,reordered:changed&&!!b&&!!t&&!added.length&&!removed.length});
  }
  const compared=diffs.filter(d=>!['unavailable','partial'].includes(d.status)).length,partialPages=diffs.filter(d=>d.status==='partial').length,unavailable=count-compared;
  const status=!base.available||!target.available||(!compared&&!partialPages)?'UNAVAILABLE':unavailable?'PARTIAL':'DONE';
  const changedPages=diffs.filter(d=>d.changed===true).length;
  const lines=[`Отчёт сравнения версий: v${baseVersion} → v${targetVersion}`,`Результат: ${status==='DONE'?'полное сравнение':status==='PARTIAL'?'частичное сравнение':'сравнение недоступно'}`,`Сравнено страниц: ${compared} из ${count}`,`Изменённых страниц среди сравнимых: ${changedPages}`,''];
  if (status==='DONE'&&!changedPages) lines.push('Изменений текста не обнаружено.');
  for (const diff of diffs.filter(d=>d.changed!==false)) {
    lines.push(`──── Страница ${diff.page} ────`);
    if (diff.changed===null) lines.push('Текст страницы не удалось полностью сравнить.');
    else if (diff.reordered) lines.push('Изменён порядок строк.');
    else { if (diff.status==='added') lines.push('Добавлена страница.'); if (diff.status==='removed') lines.push('Удалена страница.'); lines.push(...diff.removed.map(l=>`− ${l}`),...diff.added.map(l=>`+ ${l}`)); }
    lines.push('');
  }
  if (warnings.length) lines.push('Предупреждения:',...warnings);
  return {status,reportText:lines.join('\n'),warnings,reportJson:{pageCount:count,comparedPages:compared,partialPages,unavailablePages:unavailable,changedPages,diffs}};
}
