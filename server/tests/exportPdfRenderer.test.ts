import fs from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { ExportPdfRenderer } from '../src/services/ExportPdfRenderer';
jest.mock('puppeteer',()=>({__esModule:true,default:{launch:jest.fn()}}));
const launch=puppeteer.launch as jest.Mock;
describe('PDF export process isolation',()=>{
 const page={setJavaScriptEnabled:jest.fn(),setRequestInterception:jest.fn(),on:jest.fn(),setContent:jest.fn(),pdf:jest.fn()},browser={newPage:jest.fn(),close:jest.fn()};
 beforeEach(()=>{jest.clearAllMocks();jest.spyOn(fs,'readFile').mockResolvedValue(Buffer.from('test font'));launch.mockResolvedValue(browser);browser.newPage.mockResolvedValue(page);browser.close.mockResolvedValue(undefined);page.setContent.mockResolvedValue(undefined);page.pdf.mockResolvedValue(Buffer.from('%PDF-result'));});
 afterEach(()=>jest.restoreAllMocks());
 it('embeds a local font, disables page scripts, blocks remote resources and closes the browser',async()=>{
  const renderer=new ExportPdfRenderer();expect((await renderer.render('<style>/* EMBED_FONT */</style><p>Кириллица</p>',true,false)).toString()).toBe('%PDF-result');expect(page.setJavaScriptEnabled).toHaveBeenCalledWith(false);expect(page.setContent.mock.calls[0][0]).toContain('data:font/ttf;base64');expect(page.pdf).toHaveBeenCalledWith(expect.objectContaining({landscape:true,format:'A4'}));expect(browser.close).toHaveBeenCalledTimes(1);
  const listener=page.on.mock.calls[0][1],abort=jest.fn(),proceed=jest.fn();listener({url:()=> 'https://external.test',abort,continue:proceed});expect(abort).toHaveBeenCalledTimes(1);expect(proceed).not.toHaveBeenCalled();
 });
 it('closes failed renders and permits the next request instead of poisoning the serialized queue',async()=>{
  page.pdf.mockRejectedValueOnce(new Error('Renderer failed'));const renderer=new ExportPdfRenderer();await expect(renderer.render('/* EMBED_FONT */',false,false)).rejects.toMatchObject({code:'EXPORT_PDF_UNAVAILABLE'});expect(browser.close).toHaveBeenCalledTimes(1);await renderer.render('/* EMBED_FONT */',true,true);expect(page.pdf).toHaveBeenLastCalledWith(expect.objectContaining({format:'A3'}));expect(browser.close).toHaveBeenCalledTimes(2);
 });
 it('runs only one Chromium render at a time',async()=>{
  let release:(_value:Buffer)=>void=()=>{};page.pdf.mockImplementationOnce(()=>new Promise<Buffer>(resolve=>{release=resolve;}));const renderer=new ExportPdfRenderer(),first=renderer.render('/* EMBED_FONT */',false,false),second=renderer.render('/* EMBED_FONT */',false,false);
  await new Promise(resolve=>setImmediate(resolve));expect(launch).toHaveBeenCalledTimes(1);release(Buffer.from('first'));expect((await first).toString()).toBe('first');await second;expect(launch).toHaveBeenCalledTimes(2);expect(browser.close).toHaveBeenCalledTimes(2);
 });
 it('uses the source-tree font during development and fails clearly if both font locations are missing',async()=>{
  const read=fs.readFile as jest.Mock;read.mockRejectedValueOnce(Object.assign(new Error('Missing build font'),{code:'ENOENT'})).mockResolvedValueOnce(Buffer.from('source font'));const renderer=new ExportPdfRenderer();await renderer.render('/* EMBED_FONT */',false,false);expect(String(read.mock.calls[1][0])).toContain('/server/assets/fonts/DejaVuSans.ttf');
  read.mockRejectedValue(Object.assign(new Error('Missing font'),{code:'ENOENT'}));await expect(renderer.render('/* EMBED_FONT */',false,false)).rejects.toMatchObject({code:'EXPORT_PDF_UNAVAILABLE'});
 });
});
