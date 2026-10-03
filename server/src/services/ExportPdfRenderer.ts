import puppeteer from 'puppeteer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../errors/ApiError';
export interface PdfRenderer {render(_html:string,_landscape:boolean,_large:boolean):Promise<Buffer>}
/** PDF requests are synchronous downloads; Chromium instances are serialized.
 * Nothing from the database is interpreted as HTML, script or a remote URL. */
export class ExportPdfRenderer implements PdfRenderer {
  private pending:Promise<void>=Promise.resolve();
  render(html:string,landscape=false,large=false):Promise<Buffer>{return this.schedule(html,landscape,large);}
  async probe():Promise<void>{const pdf=await this.schedule('<html><style>/* EMBED_FONT */</style><body style="font-family:Engineering">Готовность · 24 · 30.09.2026</body></html>',false,false,10000);if(pdf.subarray(0,4).toString()!=='%PDF')throw new Error('Invalid PDF renderer output');}
  private schedule(html:string,landscape:boolean,large:boolean,timeout=120000):Promise<Buffer>{
    const result=this.pending.then(()=>this.generate(html,landscape,large,timeout));this.pending=result.then(()=>undefined,()=>undefined);return result;
  }
  private async generate(html:string,landscape:boolean,large:boolean,timeout:number):Promise<Buffer>{
    let browser:Awaited<ReturnType<typeof puppeteer.launch>>|undefined;
    try{
      const font=await fs.readFile(path.resolve(__dirname,'../assets/fonts/DejaVuSans.ttf')).catch(error=>{if(error.code!=='ENOENT')throw error;return fs.readFile(path.resolve(__dirname,'../../assets/fonts/DejaVuSans.ttf'));});
      browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,timeout:Math.min(timeout,30000),args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu']});
      const page=await browser.newPage();await page.setJavaScriptEnabled(false);await page.setRequestInterception(true);page.on('request',request=>{if(request.url().startsWith('data:')||request.url()==='about:blank')void request.continue();else void request.abort();});
      await page.setContent(html.replace('/* EMBED_FONT */',`@font-face{font-family:Engineering;src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype');font-weight:100 900;}`),{waitUntil:'load',timeout:Math.min(timeout,30000)});
      return Buffer.from(await page.pdf({format:large?'A3':'A4',landscape,waitForFonts:true,printBackground:true,margin:{top:'15mm',bottom:'18mm',left:'15mm',right:'15mm'},displayHeaderFooter:true,headerTemplate:'<span></span>',footerTemplate:'<div style="width:100%;text-align:center;font:9px Arial;color:#667085"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',timeout}));
    }catch(error){throw new ApiError(503,'EXPORT_PDF_UNAVAILABLE',`Не удалось сформировать PDF. Проверьте Chromium и шрифты на сервере${error instanceof Error&&error.message.includes('ENOENT')?' (файл шрифта отсутствует)':''}`);}
    finally{await browser?.close();}
  }
}

export const exportPdfRenderer = new ExportPdfRenderer();
