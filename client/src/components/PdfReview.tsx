import React, { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Input, Radio, Space, Spin, Typography } from 'antd';
import { documentService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import PdfTagSearch from './PdfTagSearch';

type Point = { x: number; y: number };
type Shape = 'stroke' | 'rectangle';
type Drawing = { shape: Shape; points: Point[] };
type Annotation = Drawing & { id: number; comment: string; authorId: number; author?: { username: string } };
type Props = { documentId: number; versionId: number; initialPage?: number; readonly?:boolean; searchEnabled?:boolean; onDirty?:(dirty:boolean)=>void };
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function shapeElement(d: Drawing, color: string) {
  if (d.points.length < 2) return null;
  const [a,b] = d.points;
  if (d.shape === 'rectangle') return <rect aria-label="Прямоугольное замечание" x={Math.min(a.x,b.x)*1000} y={Math.min(a.y,b.y)*1000}
    width={Math.abs(a.x-b.x)*1000} height={Math.abs(a.y-b.y)*1000} fill="none"
    stroke={color} strokeWidth={3} vectorEffect="non-scaling-stroke" />;
  return <polyline points={d.points.map(p => `${p.x*1000},${p.y*1000}`).join(' ')} fill="none"
    stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
}
export default function PdfReview({ documentId, versionId, initialPage = 1,readonly=false,searchEnabled=false,onDirty }: Props) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const [page, setPage] = useState(initialPage);
  const [zoom, setZoom] = useState(100);
  const [pages, setPages] = useState(1);
  const [url, setUrl] = useState('');
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [shape, setShape] = useState<Shape>('rectangle');
  const [draft, setDraft] = useState<Drawing | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const drag = useRef<Drawing | null>(null);
  useEffect(() => {
    let alive = true; let objectUrl = '';
    setUrl(''); setError(false); setDraft(null); setComment(''); setAnnotations([]); setActiveId(null); setAllowed(false);
    Promise.all([documentService.getPdfPage(documentId, versionId, page, zoom),
      documentService.listAnnotations(documentId, versionId, page), documentService.getReview(documentId, versionId)])
      .then(([p, a, review]) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(p.image); setUrl(objectUrl); setPages(p.pages); setAnnotations(a);
        setAllowed(!readonly&&review.status === 'in_review' && !!user && review.reviewerIds.includes(user.id) &&
          !review.decisions.some((d: { reviewerId: number }) => d.reviewerId === user.id));
      }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [documentId, versionId, page, zoom, user,readonly]);
  useEffect(()=>{onDirty?.(!!draft||busy);},[draft,busy,onDirty]);
  const point = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX-rect.left)/rect.width), y: clamp((e.clientY-rect.top)/rect.height) };
  };
  const start = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!allowed || busy || draft || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e); drag.current = { shape, points: [p,p] }; setDraft(drag.current);
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current; if (!d) return;
    const p = point(e);
    const points = d.shape === 'rectangle' ? [d.points[0],p] :
      d.points.length >= 500 ? [...d.points.slice(0,499),p] : [...d.points,p];
    drag.current = { ...d, points }; setDraft(drag.current);
  };
  const stop = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    move(e); drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const save = async () => {
    if (!draft || !comment.trim() || busy) return;
    setBusy(true);
    try {
      await documentService.createAnnotation(documentId, versionId, page, { ...draft, comment });
      setAnnotations(await documentService.listAnnotations(documentId, versionId, page));
      setDraft(null); setComment(''); message.success('Замечание сохранено');
    } catch (e: any) { message.error(e?.response?.data?.message || 'Не удалось сохранить замечание'); }
    finally { setBusy(false); }
  };
  return <Space direction="vertical" style={{ width:'100%' }}>
    <Space wrap>
      <Button disabled={page<=1 || busy || !!draft} onClick={() => setPage(p => p-1)}>←</Button>
      <Typography.Text>Страница {page} из {pages}</Typography.Text>
      <Button disabled={page>=pages || busy || !!draft} onClick={() => setPage(p => p+1)}>→</Button>
      <Button disabled={zoom<=100 || !!draft} onClick={()=>setZoom(z=>Math.max(100,z-50))}>−</Button>
      <Typography.Text>{zoom}%</Typography.Text>
      <Button disabled={zoom>=300 || !!draft} onClick={()=>setZoom(z=>Math.min(300,z+50))}>+</Button>
      {allowed && <Radio.Group value={shape} onChange={e=>setShape(e.target.value)} disabled={!!draft || busy}>
        <Radio.Button value="rectangle">Прямоугольник</Radio.Button><Radio.Button value="stroke">Карандаш</Radio.Button>
      </Radio.Group>}
    </Space>
    {searchEnabled && <PdfTagSearch key={documentId + ':' + versionId} documentId={documentId} versionId={versionId}
      preventNavigation={busy || !!draft} onPage={setPage} />}
    {error ? <Alert type="error" message="Не удалось отобразить PDF. Проверьте доступность файла и PyMuPDF." /> :
      !url ? <Spin /> : <div className="pdf-workspace">
        <div className="pdf-sheet">
        <div style={{position:'relative', width:`${zoom}%`,lineHeight:0}}>
          <img src={url} alt={`Страница ${page}`} style={{width:'100%',display:'block'}} draggable={false}/>
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Графические замечания"
            style={{position:'absolute',inset:0,width:'100%',height:'100%',touchAction:allowed?'none':'auto',cursor:allowed?'crosshair':'default'}}
            onPointerDown={start} onPointerMove={move} onPointerUp={stop}
            onPointerCancel={()=>{drag.current=null;setDraft(null);}}>
            {annotations.map(a=><g key={a.id}>{shapeElement(a, activeId===a.id?'#ea580c':'#bf1230')}</g>)}
            {draft && shapeElement(draft,'#2563eb')}
          </svg>
        </div></div>
        <div className="pdf-notes">
          <Typography.Title level={5}>Замечания на листе ({annotations.length})</Typography.Title>
          {!allowed && <Typography.Text type="secondary">Рисование доступно назначенному проверяющему до принятия решения.</Typography.Text>}
          {draft && <Space direction="vertical" style={{width:'100%',marginBottom:12}}>
            <Input.TextArea value={comment} onChange={e=>setComment(e.target.value)} placeholder="Опишите замечание" maxLength={2000} />
            <Space><Button type="primary" onClick={save} disabled={!comment.trim()} loading={busy}>Сохранить</Button>
              <Button disabled={busy} onClick={()=>{setDraft(null);setComment('');}}>Отмена</Button></Space>
          </Space>}
          {annotations.map(a=><div key={a.id} style={{padding:8,border:'1px solid #ddd',marginBottom:8, cursor:'pointer',
            background:activeId===a.id?'#fff7ed':undefined}} onClick={()=>setActiveId(a.id)}>
            <Typography.Text strong>{a.author?.username || `Пользователь ${a.authorId}`}</Typography.Text>
            <Typography.Paragraph style={{margin:0,whiteSpace:'pre-wrap'}}>{a.comment}</Typography.Paragraph>
          </div>)}
        </div>
      </div>}
  </Space>;
}
