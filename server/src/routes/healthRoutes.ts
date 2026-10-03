import { Router } from 'express';
import { ServerReadiness } from '../services/ServerReadiness';
export function createHealthRouter(readiness:ServerReadiness){
  const router=Router();router.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
  router.get('/live',(_req,res)=>{res.json({status:'alive'});});
  router.get('/ready',async(req,res)=>{try{const report=await readiness.check();res.status(report.status==='ready'?200:503).json({...report,...(report.status==='ready'?{}:{error:{code:'SERVER_NOT_READY',message:'Сервер ещё не готов к полной работе',requestId:req.requestId}})});}catch{res.status(503).json({status:'not_ready',error:{code:'READINESS_CHECK_FAILED',message:'Не удалось проверить готовность',requestId:req.requestId}});}});
  return router;
}
