import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { pdfExtractSchema, PdfExtract } from '../contracts/documents';

export async function extractPdfText(file: string): Promise<PdfExtract> {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'asuopt-pdf-')),output=path.join(directory,'extract.json');
  try {
    await new Promise<void>((resolve,reject)=>{
      const process=spawn(globalThis.process.env.PYTHON_EXECUTABLE || 'python3',[path.join(__dirname,'../workers/extract_pdf_text.py'),file,output],{timeout:120000});
      let stderr=''; process.stderr.on('data',(data:Buffer)=>{stderr=(stderr+data.toString()).slice(-8192);});
      process.once('error',reject); process.once('close',(code,signal)=>code===0?resolve():reject(new Error(`PDF worker: ${signal??code}. ${stderr}`)));
    });
    const result=pdfExtractSchema.parse(JSON.parse(await fs.readFile(output,'utf8')));
    const numbers=new Set(result.pages.map(p=>p.page));
    if (numbers.size!==result.pages.length || result.pages.some(p=>p.page>result.pageCount)) throw new Error('Некорректные номера страниц PDF worker');
    return result;
  } finally { await fs.rm(directory,{recursive:true,force:true}); }
}
