import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, Form, Input, Modal, Popconfirm, Progress, Select, Space, Table, Tabs, Tag, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { UploadFile } from 'antd/es/upload/interface';
import { CloseOutlined, DownloadOutlined, EditOutlined, HistoryOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createDocumentSchema, documentVersionSchema, updateDocumentSchema } from '../../../../server/src/contracts/documents';
import { useProject } from '../../contexts/ProjectContext';
import { workspaceError, type WorkspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { documentsApi, newRequestKey, saveDownload, type ComparisonDto, type DocumentDto, type DocumentVersionDto } from './api';
import PdfGraphics from './PdfGraphics';
import ComparisonReport from './ComparisonReport';
import PdfViewer, { type PdfViewerTarget } from './PdfViewer';
import DocumentDevices from './DocumentDevices';
import './documents.css';

type Editor={kind:'create'}|{kind:'edit'|'version';document:DocumentDto};
type Values={name:string;description?:string;changeComment?:string;file?:UploadFile[];compareWithPrevious?:boolean};
const positive=(value:string|null|undefined,maximum=Number.MAX_SAFE_INTEGER)=>{const number=Number(value);return Number.isSafeInteger(number)&&number>0&&number<=maximum?number:undefined;};
const date=(value:string|null)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('ru-RU'):'—';
const size=(bytes:number|null)=>bytes===null?'—':bytes<1024?`${bytes} Б`:bytes<1048576?`${(bytes/1024).toFixed(1)} КБ`:`${(bytes/1048576).toFixed(1)} МБ`;
const active=(status:string|null|undefined)=>status==='PENDING'||status==='RUNNING';
const statuses:Record<string,{label:string;color?:string}>={CANCELLED:{label:'Отменено'},PENDING:{label:'В очереди'},RUNNING:{label:'Выполняется',color:'processing'},DONE:{label:'Готово',color:'success'},PARTIAL:{label:'Частичное сравнение',color:'warning'},UNAVAILABLE:{label:'Сравнение недоступно'},FAILED:{label:'Ошибка',color:'error'}};
const statusTag=(status:string|null)=><Tag color={status?statuses[status]?.color:undefined}>{status?statuses[status]?.label??status:'Без сравнения'}</Tag>;
const documentKey=(projectId:number)=>['project',projectId,'documents'] as const;
export default function DocumentsPage() {
  const {currentProjectId,currentProject}=useProject(),{documentId:routeDocumentId}=useParams();
  const projectId=currentProjectId!,documentId=positive(routeDocumentId),archived=currentProject?.status==='archived',readonly=archived||currentProject?.role==='reader';
  const client=useQueryClient(),navigate=useNavigate(),{message}=App.useApp();
  const [url,setUrl]=useSearchParams(),q=url.get('q')??'',page=positive(url.get('page'),1000000)??1,versionPage=positive(url.get('versionPage'),1000000)??1,comparisonId=positive(url.get('comparison'));
  const [viewer,setViewer]=useState<PdfViewerTarget>(), [devicesOpen,setDevicesOpen]=useState(false);
  const viewerOpener = useRef<HTMLElement>(null);
  const openViewer = (target: PdfViewerTarget, trigger: HTMLElement) => {
    viewerOpener.current = trigger;
    setViewer(target);
  };
  const closeViewer = () => {
    setViewer(undefined);
    requestAnimationFrame(() => viewerOpener.current?.focus());
  };
  const [search,setSearch]=useState(q);useEffect(()=>setSearch(q),[q]);
  const change=(changes:Record<string,string|undefined>,resetPage=false)=>{const next=new URLSearchParams(url);if(resetPage)next.delete('page');for(const [key,value]of Object.entries(changes)) {if(value)next.set(key,value);else next.delete(key);}setUrl(next);};
  const selectDocument=(id?:number)=>{const next=new URLSearchParams(url);next.delete('versionPage');next.delete('comparison');void navigate({pathname:`/projects/${projectId}/documents${id===undefined?'':`/${id}`}`,search:next.toString()});};
  const params={q,limit:25,offset:(page-1)*25};
  const list=useQuery({queryKey:[...documentKey(projectId),'list',params],queryFn:({signal})=>documentsApi.list(projectId,params,signal),refetchInterval:query=>query.state.data?.items.some(doc=>active(doc.latestVersion?.comparisonStatus))?2000:false});
  const detail=useQuery({queryKey:[...documentKey(projectId),documentId,'detail'],queryFn:({signal})=>documentsApi.detail(projectId,documentId!,signal),enabled:documentId!==undefined});
  const versions=useQuery({queryKey:[...documentKey(projectId),documentId,'versions',versionPage],queryFn:({signal})=>documentsApi.versions(projectId,documentId!,{q:'',limit:10,offset:(versionPage-1)*10},signal),enabled:documentId!==undefined,refetchInterval:query=>query.state.data?.items.some(version=>active(version.comparisonStatus))?2000:false});
  const report=useQuery({queryKey:[...documentKey(projectId),documentId,'comparison',comparisonId],queryFn:({signal})=>documentsApi.comparison(projectId,documentId!,comparisonId!,signal),enabled:documentId!==undefined&&comparisonId!==undefined,refetchInterval:query=>active(query.state.data?.status)?1000:false});
  const refresh=useCallback(async()=>{await Promise.all([client.invalidateQueries({queryKey:documentKey(projectId)}),client.invalidateQueries({queryKey:['project',projectId,'metadata']}),client.invalidateQueries({queryKey:['projects']})]);},[client,projectId]);
  const [discardMode,setDiscardMode]=useState<'close'|'navigate'|'comparison'>();
  const [editor,setEditor]=useState<Editor>(),[dirty,setDirty]=useState(false),[error,setError]=useState<WorkspaceError>(),[form]=Form.useForm<Values>();
  const [sent,setSent]=useState<{loaded:number;total?:number}>(),[downloading,setDownloading]=useState<string>();
  const mounted=useRef(true),requests=useRef(new Set<AbortController>()),requestKey=useRef<string|undefined>(undefined);
  useEffect(()=>{mounted.current=true;const pending=requests.current;return()=>{mounted.current=false;pending.forEach(controller=>controller.abort());pending.clear();};},[]);
  const request=async<T,>(action:(_signal:AbortSignal)=>Promise<T>)=>{const controller=new AbortController();requests.current.add(controller);try{return await action(controller.signal);}finally{requests.current.delete(controller);}};
  const close=useCallback(()=>{setEditor(undefined);setDirty(false);setError(undefined);setSent(undefined);requestKey.current=undefined;},[]);
  const save=useMutation({mutationFn:async(values:Values)=>{
    if(!editor||readonly)throw new Error('Проект доступен только для чтения');
    if(editor.kind==='edit') return {document:await request(signal=>documentsApi.update(projectId,editor.document.id,updateDocumentSchema.parse({name:values.name,description:values.description||null,expectedUpdatedAt:editor.document.updatedAt}),signal)),comparisonId:null};
    const selected=values.file?.[0]?.originFileObj;if(!selected)throw new Error('Выберите файл');
    requestKey.current??=newRequestKey();setSent({loaded:0,total:selected.size});
    const progress=(loaded:number,total:number|undefined)=>{if(mounted.current)setSent({loaded,total});};
    if(editor.kind==='create')return request(signal=>documentsApi.create(projectId,createDocumentSchema.parse({name:values.name,description:values.description||null,changeComment:values.changeComment??'',requestKey:requestKey.current}),selected,signal,progress));
    return request(signal=>documentsApi.addVersion(projectId,editor.document.id,documentVersionSchema.parse({expectedUpdatedAt:editor.document.updatedAt,changeComment:values.changeComment??'',compareWithPrevious:values.compareWithPrevious===false?'false':'true',requestKey:requestKey.current}),selected,signal,progress));
  },onSuccess:async result=>{
    if(!mounted.current)return;close();await refresh();if(!mounted.current)return;
    const next=new URLSearchParams(url);next.delete('versionPage');if(result.comparisonId)next.set('comparison',String(result.comparisonId));else next.delete('comparison');
    await navigateCommitted({pathname:`/projects/${projectId}/documents/${result.document.id}`,search:next.toString()});void message.success('Документ сохранён');
  },onError:failure=>{if(!mounted.current)return;const details=workspaceError(failure);setError(details);if(details.fieldErrors)form.setFields(Object.entries(details.fieldErrors).filter(([key])=>['name','description','changeComment','file'].includes(key)).map(([name,errors])=>({name:name as keyof Values,errors})));}});
  const remove=useMutation({mutationFn:(document:DocumentDto)=>request(signal=>documentsApi.remove(projectId,document.id,document.updatedAt,signal)),onSuccess:async(result,_document)=>{
    if(!mounted.current)return;if(result.cleanupPending)void message.warning('Документ удалён. Очистка файлов будет повторена при восстановлении хранилища.');else void message.success('Документ удалён');
    if(documentId===_document.id){const next=new URLSearchParams(url);next.delete('comparison');next.delete('versionPage');await navigateCommitted({pathname:`/projects/${projectId}/documents`,search:next.toString()});}await refresh();
  },onError:failure=>{if(mounted.current)void message.error(workspaceError(failure).message);}});
  const open=(next:Editor)=>{form.resetFields();form.setFieldsValue({name:next.kind==='edit'?next.document.name:'',description:next.kind==='edit'?next.document.description??'':'',changeComment:'',file:[],compareWithPrevious:true});setEditor(next);setDirty(false);setError(undefined);setSent(undefined);requestKey.current=undefined;};
  const cancel=()=>{if(save.isPending)return;if(!dirty)close();else setDiscardMode('close');};
  const reloadEditor=async()=>{if(!editor||editor.kind==='create')return;try{const latest=await request(signal=>documentsApi.detail(projectId,editor.document.id,signal));if(mounted.current){setEditor({...editor,document:latest});requestKey.current=undefined;setError(undefined);void message.info(`Данные обновлены. Последняя версия: ${latest.latestVersion?.versionNumber??'—'}. Проверьте изменения перед сохранением.`);}}catch(failure){if(mounted.current)setError(workspaceError(failure));}};
  const download=async(doc:DocumentDto,version:DocumentVersionDto)=>{const key=`${doc.id}:${version.id}`;setDownloading(key);try{const blob=await request(signal=>documentsApi.download(projectId,doc.id,version.id,signal));if(mounted.current)saveDownload(blob,version.filename);}catch(failure){if(mounted.current)void message.error(workspaceError(failure).message);}finally{if(mounted.current)setDownloading(undefined);}};
  const downloadReport=async()=>{if(!documentId||!comparisonId)return;setDownloading('report');try{const blob=await request(signal=>documentsApi.downloadReport(projectId,documentId,comparisonId,signal));if(mounted.current)saveDownload(blob,`Сравнение-${comparisonId}.txt`);}catch(failure){if(mounted.current)void message.error(workspaceError(failure).message);}finally{if(mounted.current)setDownloading(undefined);}};
  const [compareOpen,setCompareOpen]=useState(false),[baseId,setBaseId]=useState<number>(),[targetId,setTargetId]=useState<number>();
  const compareKey=useRef<string|undefined>(undefined);
  const compare=useMutation({mutationFn:async()=>{if(!documentId||!baseId||!targetId)throw new Error('Выберите две версии');compareKey.current??=newRequestKey();return request(signal=>documentsApi.compare(projectId,documentId,baseId,targetId,compareKey.current!,signal));},onSuccess:async result=>{if(!mounted.current)return;setCompareOpen(false);const next=new URLSearchParams(url);next.set('comparison',String(result.id));await navigateCommitted({pathname:`/projects/${projectId}/documents/${documentId}`,search:next.toString()});await refresh();},onError:failure=>{if(mounted.current)void message.error(workspaceError(failure).message);}});
  const versionsForComparison=useInfiniteQuery({queryKey:[...documentKey(projectId),documentId,'comparison-versions'],queryFn:({signal,pageParam})=>documentsApi.versions(projectId,documentId!,{q:'',limit:100,offset:pageParam},signal),initialPageParam:0,getNextPageParam:last=>last.items.length>0&&last.offset+last.items.length<last.total?last.offset+last.items.length:undefined,enabled:compareOpen&&documentId!==undefined});
  const comparisonVersions=[...new Map((versionsForComparison.data?.pages.flatMap(page=>page.items)??[]).map(version=>[version.id,version])).values()];
  const navigationAllowed=useRef(false),busy=save.isPending||remove.isPending||compare.isPending;
  const compareDirty=compareOpen&&(baseId!==undefined||targetId!==undefined);
  const navigateCommitted=async(to:{pathname:string;search:string})=>{navigationAllowed.current=true;try{await navigate(to);}finally{navigationAllowed.current=false;}};
  const blocker=useBlocker(({currentLocation,nextLocation})=>(!navigationAllowed.current&&(dirty||compareDirty||busy))&&(currentLocation.pathname!==nextLocation.pathname||currentLocation.search!==nextLocation.search));
  useEffect(()=>{if(blocker.state!=='blocked'||busy)return;if(!dirty&&!compareDirty){blocker.proceed();return;}setDiscardMode('navigate');},[blocker,busy,dirty,compareDirty]);
  useEffect(()=>{const guard=(event:BeforeUnloadEvent)=>{if(!navigationAllowed.current&&(dirty||compareDirty||busy)){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty,compareDirty,busy]);
  const columns:ColumnsType<DocumentDto>=[
    {title:'Документ',key:'name',width:300,render:(_,doc)=><div><Button type="link" className="document-name" onClick={()=>selectDocument(doc.id)}>{doc.name}</Button><Typography.Paragraph className="document-description" type="secondary" ellipsis={{rows:2}}>{doc.description||'Без описания'}</Typography.Paragraph></div>},
    {title:'Последняя версия',key:'latest',width:230,render:(_,doc)=><div>{doc.latestVersion?<><Tag>v{doc.latestVersion.versionNumber}</Tag><span className="document-filename">{doc.latestVersion.filename}</span><div className="document-version-meta">{size(doc.latestVersion.fileSize)} · {statusTag(doc.latestVersion.comparisonStatus)}</div></>:'Нет версий'}</div>},
    {title:'Обновлён',dataIndex:'updatedAt',width:165,render:date},
    {title:'Действия',key:'actions',width:270,render:(_,doc)=><Space wrap><Button size="small" aria-label={`История версий: ${doc.name}`} icon={<HistoryOutlined aria-hidden />} onClick={()=>selectDocument(doc.id)}>Версии ({doc.versionCount})</Button><Button size="small" aria-label={`Новая версия: ${doc.name}`} icon={<UploadOutlined aria-hidden />} disabled={readonly} onClick={()=>open({kind:'version',document:doc})}>Новая версия</Button>{doc.latestVersion&&<Button size="small" aria-label={`Скачать последнюю версию: ${doc.name}`} icon={<DownloadOutlined aria-hidden />} loading={downloading===`${doc.id}:${doc.latestVersion.id}`} disabled={downloading!==undefined} onClick={()=>{void download(doc,doc.latestVersion!);}} />}</Space>},
  ];
  const versionColumns:ColumnsType<DocumentVersionDto>=[
    {title:'Версия',dataIndex:'versionNumber',width:80,render:number=><Tag>v{number}</Tag>},
    {title:'Файл и комментарий',key:'file',width:320,render:(_,version)=><div><Typography.Text>{version.filename}</Typography.Text><Typography.Paragraph type="secondary" className="document-description">{version.changeComment||'Без комментария'} · {size(version.fileSize)}</Typography.Paragraph></div>},
    {title:'Загружен',dataIndex:'createdAt',width:165,render:date},
    {title:'Сравнение',key:'comparison',width:220,render:(_,version)=><Space direction="vertical">{statusTag(version.comparisonStatus)}{version.comparisonId&&<Button size="small" aria-label={`Отчёт сравнения версии ${version.versionNumber}`} onClick={()=>change({comparison:String(version.comparisonId)})}>Отчёт сравнения</Button>}</Space>},
    {title:'Просмотр',key:'preview',width:120,render:(_,version)=>version.filename.toLowerCase().endsWith('.pdf')&&<Button aria-label={`Просмотр PDF версии ${version.versionNumber}`} onClick={event=>openViewer({documentId:documentId!,versionId:version.id,filename:version.filename},event.currentTarget)}>PDF</Button>},
    {title:'',key:'download',width:70,render:(_,version)=><Button aria-label={`Скачать версию ${version.versionNumber}`} icon={<DownloadOutlined aria-hidden />} loading={downloading===`${documentId}:${version.id}`} disabled={downloading!==undefined||!detail.data} onClick={()=>{if(detail.data)void download(detail.data,version);}} />},
  ];
  const title=editor?.kind==='edit'?'Изменить документ':editor?.kind==='version'?'Загрузить новую версию':'Загрузить документ';
  const reportTitle=report.data?.baseVersion&&report.data.targetVersion?`Сравнение: v${report.data.baseVersion.versionNumber} → v${report.data.targetVersion.versionNumber}`:'Сравнение версий';
  const jobText=(comparison:ComparisonDto)=>({queued:'В очереди',starting:'Запуск обработки',extracting_base:'Извлечение базового PDF',extracting_target:'Извлечение нового PDF',comparing:'Сравнение текста',recovered:'Восстановлено после перезапуска'}[comparison.job?.stage??'']??'Обработка');
  return <div className="page documents-page">
    <div className="documents-title"><div className="page-title"><Typography.Title level={3}>Документы</Typography.Title><Typography.Text type="secondary">Файлы проекта, версии и постраничное сравнение PDF</Typography.Text></div><Button type="primary" icon={<PlusOutlined aria-hidden />} disabled={readonly} onClick={()=>open({kind:'create'})}>Загрузить документ</Button></div>
    {archived&&<Alert showIcon type="info" message="Архивный проект: документы доступны для чтения и скачивания." />}
    <Card className="documents-surface"><div className="documents-toolbar"><Input.Search aria-label="Поиск документов" value={search} maxLength={255} placeholder="Название или описание" allowClear onChange={event=>{setSearch(event.target.value);if(!event.target.value)change({q:undefined},true);}} onSearch={value=>change({q:value.trim()||undefined},true)} /><Button aria-label="Обновить документы" icon={<ReloadOutlined aria-hidden />} loading={list.isFetching} onClick={()=>{void refresh();}}>Обновить</Button></div>
      {list.isError?<QueryError error={list.error} retry={list.refetch}/>:<Table rowKey="id" columns={columns} dataSource={list.data?.items??[]} loading={list.isPending} scroll={{x:965}} rowClassName={doc=>doc.id===documentId?'document-selected':''} pagination={{current:page,pageSize:25,total:list.data?.total??0,showSizeChanger:false,showTotal:total=>`Всего документов: ${total}`}} locale={{emptyText:q?'Документы по заданным условиям не найдены':'Загрузите первый документ'}} onChange={pagination=>change({page:String(pagination.current??1)})} />}
    </Card>
    {routeDocumentId&&!documentId&&<Alert showIcon type="error" message="Некорректная ссылка на документ" action={<Button onClick={()=>selectDocument()}>К списку</Button>} />}
    {documentId!==undefined&&(detail.isError?<QueryError error={detail.error} retry={detail.refetch}/>:detail.isPending?<Loading/>:<Card className="document-history" title={<div><Typography.Text strong>{detail.data.name}</Typography.Text><div className="document-history-subtitle">История версий · {detail.data.versionCount}</div></div>} extra={<Button aria-label="Закрыть историю версий" icon={<CloseOutlined aria-hidden />} onClick={()=>selectDocument()}/>}>
      <Typography.Paragraph className="document-description">{detail.data.description||'Без описания'}</Typography.Paragraph>
      <Space wrap className="document-history-actions"><Button icon={<UploadOutlined aria-hidden />} disabled={readonly} onClick={()=>open({kind:'version',document:detail.data})}>Новая версия</Button><Button icon={<EditOutlined aria-hidden />} disabled={readonly} onClick={()=>open({kind:'edit',document:detail.data})}>Изменить документ</Button><Button disabled={readonly||detail.data.versionCount<2} onClick={()=>{setBaseId(undefined);setTargetId(undefined);compareKey.current=undefined;setCompareOpen(true);}}>Сравнить версии</Button><Popconfirm title="Удалить документ со всеми версиями?" description={`Документ, версии, отчёты и связи с устройствами (${detail.data.deviceLinkCount ?? 0}) будут удалены.`} okText="Удалить" cancelText="Отмена" onConfirm={()=>remove.mutateAsync(detail.data).catch(()=>undefined)}><Button danger disabled={readonly} loading={remove.isPending}>Удалить документ</Button></Popconfirm></Space>
      <Button className="spaced" onClick={()=>setDevicesOpen(current=>!current)}>Устройства документа · {detail.data.deviceLinkCount??0}</Button>
      <Link className="document-remarks-link" to={`/projects/${projectId}/team?view=remarks&targetKind=document&targetId=${documentId}`}>Замечания к документу</Link>
      {devicesOpen&&<DocumentDevices key={`${projectId}:${documentId}`} projectId={projectId} documentId={documentId}/>}
      {versions.isError?<QueryError error={versions.error} retry={versions.refetch}/>:<Table rowKey="id" columns={versionColumns} dataSource={versions.data?.items??[]} loading={versions.isPending} scroll={{x:855}} pagination={{current:versionPage,pageSize:10,total:versions.data?.total??0,showSizeChanger:false,showTotal:total=>`Всего версий: ${total}`}} onChange={pagination=>change({versionPage:String(pagination.current??1)})} locale={{emptyText:'У документа пока нет версий'}} />}
    </Card>)}
    <Modal title={title} open={editor!==undefined} onCancel={cancel} maskClosable={false} closable={!save.isPending} footer={<Space><Button disabled={save.isPending} onClick={cancel}>Отмена</Button><Button type="primary" loading={save.isPending} onClick={()=>form.submit()}>Сохранить</Button></Space>}>
      {error&&<Alert showIcon type="error" message={error.message} description={error.requestId&&`Запрос: ${error.requestId}`} action={error.code==='DOCUMENT_VERSION_CONFLICT'?<Button onClick={()=>{void reloadEditor();}}>Обновить данные документа</Button>:undefined} />}
      {editor?.kind==='version'&&<Alert type="info" message={editor.document.name} description={`Последняя версия: ${editor.document.latestVersion?.versionNumber??'—'}. Предыдущие файлы сохранятся.`} />}
      <Form form={form} layout="vertical" disabled={save.isPending} onValuesChange={()=>{setDirty(true);setError(undefined);requestKey.current=undefined;}} onFinish={values=>{setError(undefined);save.mutate(values);}}>
        {editor?.kind!=='version'&&<><Form.Item name="name" label="Название документа" rules={[{required:true,whitespace:true,message:'Укажите название'}]}><Input aria-label="Название документа" maxLength={255}/></Form.Item><Form.Item name="description" label="Описание"><Input.TextArea aria-label="Описание документа" maxLength={10000} autoSize={{minRows:2,maxRows:6}}/></Form.Item></>}
        {editor?.kind!=='edit'&&<><Form.Item name="file" label="Файл" valuePropName="fileList" getValueFromEvent={event=>Array.isArray(event)?event:event?.fileList} rules={[{validator:async(_rule,files:UploadFile[]|undefined)=>{if(!files?.[0]?.originFileObj)throw new Error('Выберите файл');if(!files[0].size)throw new Error('Файл пуст');}}]} extra="До 50 МБ. Постраничное текстовое сравнение доступно для PDF; OCR не выполняется."><Upload.Dragger maxCount={1} beforeUpload={selected=>{if(!selected.size||selected.size>50*1024*1024){void message.error(!selected.size?'Файл пуст':'Размер файла превышает 50 МБ');return Upload.LIST_IGNORE;}return false;}}><UploadOutlined/><p>Выберите файл или перетащите его сюда</p></Upload.Dragger></Form.Item><Form.Item name="changeComment" label="Комментарий к версии"><Input.TextArea aria-label="Комментарий к версии" maxLength={10000} autoSize={{minRows:2,maxRows:4}}/></Form.Item></>}
        {editor?.kind==='version'&&<Form.Item name="compareWithPrevious" valuePropName="checked"><Checkbox>Сравнить с предыдущей версией</Checkbox></Form.Item>}
      </Form>
      {save.isPending&&sent&&<div aria-live="polite"><Typography.Text>{sent.total&&sent.loaded>=sent.total?'Файл передан. Сохранение версии…':`Передано ${size(sent.loaded)}${sent.total?` из ${size(sent.total)}`:''}`}</Typography.Text>{sent.total&&<Progress percent={Math.min(100,Math.floor(sent.loaded/sent.total*100))} status="active"/>}</div>}
    </Modal>
    <Modal title="Сравнить версии" open={compareOpen} maskClosable={false} onCancel={()=>{if(!compare.isPending){if(compareDirty)setDiscardMode('comparison');else setCompareOpen(false);}}} onOk={()=>compare.mutate()} okText="Начать сравнение" cancelText="Отмена" confirmLoading={compare.isPending} okButtonProps={{disabled:!baseId||!targetId||baseId===targetId||readonly}} closable={!compare.isPending} cancelButtonProps={{disabled:compare.isPending}}>
      {versionsForComparison.isError?<QueryError error={versionsForComparison.error} retry={versionsForComparison.refetch}/>:<Space direction="vertical" className="comparison-version-select"><Typography.Text>Выберите разные версии. Предыдущие отчёты сохранятся.</Typography.Text>{versionsForComparison.hasNextPage&&<Button loading={versionsForComparison.isFetchingNextPage} onClick={()=>{void versionsForComparison.fetchNextPage();}}>Загрузить ещё версии</Button>}<Select showSearch optionFilterProp="label" aria-label="Базовая версия" placeholder="Базовая версия" loading={versionsForComparison.isPending} disabled={compare.isPending} value={baseId} options={comparisonVersions.map(version=>({value:version.id,label:`v${version.versionNumber} · ${version.filename}`}))} onChange={value=>{setBaseId(value);compareKey.current=undefined;}}/><Select showSearch optionFilterProp="label" aria-label="Новая версия" placeholder="Новая версия" loading={versionsForComparison.isPending} disabled={compare.isPending} value={targetId} options={comparisonVersions.map(version=>({value:version.id,label:`v${version.versionNumber} · ${version.filename}`}))} onChange={value=>{setTargetId(value);compareKey.current=undefined;}}/></Space>}
    </Modal>
    <Modal title={discardMode==='navigate'?'Есть несохранённые изменения':'Отменить изменения?'} open={discardMode!==undefined} maskClosable={false} okText={discardMode==='navigate'?'Перейти без сохранения':'Отменить изменения'} cancelText={discardMode==='navigate'?'Остаться':'Продолжить редактирование'} onCancel={()=>{setDiscardMode(undefined);if(discardMode==='navigate'&&blocker.state==='blocked')blocker.reset();}} onOk={()=>{setDiscardMode(undefined);if(discardMode==='comparison')setCompareOpen(false);else close();if(discardMode==='navigate'){setCompareOpen(false);if(blocker.state==='blocked')blocker.proceed();}}}>
      <Typography.Paragraph>{discardMode==='navigate'?'Потерять изменения документа и перейти?':'Введённые данные и выбранный файл будут потеряны.'}</Typography.Paragraph>
    </Modal>
    {viewer&&<PdfViewer key={`${viewer.documentId}:${viewer.versionId}:${viewer.page ?? 1}`} projectId={projectId} target={viewer} onClose={closeViewer}/>}
    <Modal title={reportTitle} open={comparisonId!==undefined&&documentId!==undefined} onCancel={()=>change({comparison:undefined})} width={1000} footer={report.data&&['DONE','PARTIAL','UNAVAILABLE'].includes(report.data.status)?<Button icon={<DownloadOutlined aria-hidden />} loading={downloading==='report'} disabled={downloading!==undefined} onClick={()=>{void downloadReport();}}>Скачать .txt</Button>:null}>
      {report.isError?<QueryError error={report.error} retry={report.refetch}/>:report.isPending?<Loading/>:<>{report.data.baseVersion?.filename.toLowerCase().endsWith('.pdf') && report.data.targetVersion?.filename.toLowerCase().endsWith('.pdf')
        ? <Tabs key={report.data.id} items={[
          { key: 'text', label: 'Текст', children: <ComparisonReport report={report.data} /> },
          { key: 'graphics', label: 'Графика', children: <PdfGraphics project={projectId} report={report.data} onOpen={openViewer} /> },
        ]} />
        : <ComparisonReport key={report.data.id} report={report.data} />}{report.data.job&&<Link to={`/projects/${projectId}/jobs/${report.data.job.id}`}>Открыть задание</Link>}{active(report.data.status)&&report.data.job&&<Typography.Paragraph aria-live="polite">{jobText(report.data)} · {report.data.job.completed} из {report.data.job.total||'—'}</Typography.Paragraph>}</>}
    </Modal>
  </div>;
}
