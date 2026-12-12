import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PdfReview from './PdfReview';
import { documentService } from '../services/api';

jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: stableReviewer }) }));
const stableReviewer = { id: 2 };
jest.mock('../services/api', () => ({
  documentService: {
    getPdfPage: jest.fn(), listAnnotations: jest.fn(), getReview: jest.fn(), createAnnotation: jest.fn()
  }
}));
const svc = documentService as jest.Mocked<typeof documentService>;
const saved: any[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  saved.length = 0;
  Object.defineProperty(URL, 'createObjectURL', { configurable:true, value: jest.fn(()=>'blob:synthetic') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable:true, value: jest.fn() });
  Object.defineProperty(window, 'PointerEvent', { configurable:true, value: MouseEvent });
  svc.getPdfPage.mockResolvedValue({image:new Blob(), pages:2});
  svc.getReview.mockResolvedValue({status:'in_review', reviewerIds:[2], decisions:[]});
  svc.listAnnotations.mockImplementation(async (_d,_v,p) => saved.filter(a=>a.page===p));
  svc.createAnnotation.mockImplementation(async (_d,_v,p,a:any) => {
    const row={...a,id:saved.length+1,page:p,authorId:2,author:{username:'Reviewer'}};
    saved.push(row); return row;
  });
});
function svgAt(w:number,h:number) {
  const svg=screen.getByLabelText('Графические замечания');
  svg.getBoundingClientRect=()=>({left:100,top:80,width:w,height:h,right:100+w,bottom:80+h,x:100,y:80,toJSON:()=>({})});
  Object.assign(svg,{setPointerCapture:jest.fn(),hasPointerCapture:()=>true,releasePointerCapture:jest.fn()});
  return svg;
}
async function mark(w:number,h:number,comment:string) {
  const svg=svgAt(w,h);
  fireEvent.pointerDown(svg,{button:0,clientX:100+w*.1,clientY:80+h*.2});
  fireEvent.pointerMove(svg,{clientX:100+w*.25,clientY:80+h*.35});
  fireEvent.pointerUp(svg,{clientX:100+w*.4,clientY:80+h*.5});
  fireEvent.change(screen.getByPlaceholderText('Опишите замечание'),{target:{value:comment}});
  fireEvent.click(screen.getByRole('button',{name:'Сохранить'}));
  await waitFor(()=>expect(screen.queryByPlaceholderText('Опишите замечание')).not.toBeInTheDocument());
  await screen.findByText(comment);
}
test('allows zooming out below fit and returning to the full page without discarding a draft', async () => {
  render(<App><PdfReview documentId={1} versionId={2}/></App>);
  await screen.findByAltText('Страница 1');
  fireEvent.click(screen.getByRole('button', {name:'−'}));
  expect(screen.getByText('50%')).toBeVisible();
  const svg = svgAt(300,420);
  fireEvent.pointerDown(svg,{button:0,clientX:125,clientY:100});
  fireEvent.pointerUp(svg,{clientX:180,clientY:150});
  expect(screen.getByRole('button', {name:'Лист целиком'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button', {name:'Отмена'}));
  fireEvent.click(screen.getByRole('button', {name:'Лист целиком'}));
  expect(screen.getByText('100%')).toBeVisible();
});
test('highlights one saved mark above overlaps and keeps the selection through zoom', async () => {
  const points = [{x:.1,y:.2},{x:.4,y:.5}];
  saved.push(
    {id:1, page:1, authorId:2, shape:'rectangle', points, comment:'Рамка'},
    {id:2, page:1, authorId:2, shape:'stroke', points, comment:'Линия'}
  );
  render(<App><PdfReview documentId={1} versionId={2} readonly/></App>);
  fireEvent.click(await screen.findByText('Рамка'));
  const note = (name:string) => screen.getByRole('button',{name:new RegExp(name)});
  const selected = () => screen.getByLabelText('Графические замечания').lastElementChild!;
  expect(note('Рамка')).toHaveAttribute('aria-pressed','true');
  expect(selected().lastElementChild).toBe(screen.getByLabelText('Прямоугольное замечание'));
  expect(selected().lastElementChild).not.toHaveAttribute('fill','none');
  fireEvent.click(screen.getByRole('button',{name:'+'}));
  await screen.findByText('Рамка');
  expect(note('Рамка')).toHaveAttribute('aria-pressed','true');
  fireEvent.click(note('Линия'));
  expect(note('Рамка')).toHaveAttribute('aria-pressed','false');
  expect(screen.getByLabelText('Прямоугольное замечание')).toHaveAttribute('fill','none');
  expect(selected().querySelectorAll('polyline')).toHaveLength(2);
  expect(selected().firstElementChild).toHaveAttribute('aria-hidden','true');
  fireEvent.click(note('Линия'));
  expect(note('Линия')).toHaveAttribute('aria-pressed','false');
  expect(selected().querySelectorAll('polyline')).toHaveLength(1);
});
test('keeps normalized rectangle and stroke coordinates through zoom, page changes and reopen', async () => {
  const view=render(<App><PdfReview documentId={1} versionId={2}/></App>);
  await screen.findByAltText('Страница 1');
  await mark(600,420,'Rectangle');
  expect(saved[0].points).toEqual([{x:.1,y:.2},{x:.4,y:.5}]);
  fireEvent.click(screen.getByRole('button',{name:'+'}));
  await waitFor(()=>expect(svc.getPdfPage).toHaveBeenLastCalledWith(1,2,1,150));
  await screen.findByText('Rectangle');
  const rectangle=screen.getByLabelText('Прямоугольное замечание');
  expect(rectangle).toHaveAttribute('x','100');
  fireEvent.click(screen.getByText('Карандаш'));
  await mark(900,600,'Stroke');
  expect(saved[1].shape).toBe('stroke');
  expect(saved[1].points[0].x).toBeCloseTo(.1);
  expect(saved[1].points[0].y).toBeCloseTo(.2);
  expect(saved[1].points[saved[1].points.length-1].x).toBeCloseTo(.4);
  fireEvent.click(screen.getByRole('button',{name:'→'}));
  await screen.findByAltText('Страница 2');
  expect(screen.queryByText('Rectangle')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'←'}));
  await screen.findByText('Stroke');
  view.unmount();
  render(<App><PdfReview documentId={1} versionId={2}/></App>);
  await screen.findByText('Rectangle');
  expect(screen.getByText('Stroke')).toBeInTheDocument();
},15000);
