import { comparePdfExtracts } from '../src/services/pdfComparison';
import { PdfExtract } from '../src/contracts/documents';
const extract=(texts:string[]):PdfExtract=>({available:true,pageCount:texts.length,pages:texts.map((text,index)=>({page:index+1,text,isScanned:false})),warnings:[]});
describe('truthful PDF page comparison',()=>{
  it('preserves dates, times, revisions, isolated numbers and duplicate lines',()=>{
    const result=comparePdfExtracts(extract(['30.09.2026\n12:00\nРев. 01\n24\n4–20 мА\n4–20 мА']),extract(['01.10.2026\n12:01\nРев. 02\n25\n4–20 мА']),1,2);
    expect(result.status).toBe('DONE');expect(result.reportJson.changedPages).toBe(1);
    expect(result.reportJson.diffs[0].removed).toEqual(['30.09.2026','12:00','Рев. 01','24','4–20 мА']);expect(result.reportJson.diffs[0].added).toEqual(['01.10.2026','12:01','Рев. 02','25']);
  });
  it('records changed ordering instead of reporting no changes',()=>{ const result=comparePdfExtracts(extract(['A\nB']),extract(['B\nA']),1,2);expect(result.reportJson.diffs[0]).toMatchObject({changed:true,reordered:true});expect(result.reportText).toContain('Изменён порядок строк'); });
  it('distinguishes known added/removed pages from missing extraction',()=>{
    const result=comparePdfExtracts(extract(['24']),extract(['24','25']),1,2);expect(result.reportJson.diffs[1]).toMatchObject({status:'added',added:['25']});
    const incomplete=extract(['24','25']);incomplete.pages.splice(1,1);
    const partial=comparePdfExtracts(incomplete,extract(['24','26']),1,2);expect(partial.status).toBe('PARTIAL');expect(partial.reportJson.diffs[1]).toMatchObject({status:'unavailable',changed:null,removed:[]});
  });
  it('does not classify failure on one entire file as removed pages or success',()=>{
    const result=comparePdfExtracts({available:false,pageCount:0,pages:[],warnings:[],error:'Broken PDF'},extract(['24']),1,2);expect(result.status).toBe('UNAVAILABLE');expect(result.reportJson.changedPages).toBe(0);expect(result.reportText).not.toContain('Удалена страница');expect(result.reportText).toContain('Broken PDF');
  });
  it('flags mixed scans/images as partial, all scans as unavailable, and retains observed text',()=>{
    const mixed=extract(['text','title']);mixed.pages[1].hasImages=true;
    const partial=comparePdfExtracts(mixed,extract(['text','other title']),1,2);expect(partial.status).toBe('PARTIAL');expect(partial.reportJson.diffs[1].baseText).toBe('title');
    const scanned=extract(['']);scanned.pages[0].isScanned=true;expect(comparePdfExtracts(scanned,scanned,1,2).status).toBe('UNAVAILABLE');
    const headerOnly=extract(['Штамп 24 В']);headerOnly.pages[0].hasImages=true;expect(comparePdfExtracts(headerOnly,headerOnly,1,2)).toMatchObject({status:'PARTIAL',reportJson:{partialPages:1,comparedPages:0}});
  });
  it('compares short engineering text and genuinely empty pages without false scan warnings',()=>{
    expect(comparePdfExtracts(extract(['24','']),extract(['25','']),1,2)).toMatchObject({status:'DONE',warnings:[],reportJson:{comparedPages:2,changedPages:1}});
  });
});
