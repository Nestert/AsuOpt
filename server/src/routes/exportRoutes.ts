import { sequelize } from '../config/database';
import { createExportCompatibility } from './exportCompatibility';
import express, { Request, Response, NextFunction } from 'express';
import * as exportController from '../controllers/exportController';
import { exportSignalsToPdfPuppeteer } from '../controllers/pdfPuppeteer';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();

router.use(authenticateToken);
router.use(createExportCompatibility(sequelize));

// Экспорт в Excel
router.get('/excel', (req: Request, res: Response, next: NextFunction) => {
  exportController.exportToExcel(req, res)
    .catch(next);
});

// Экспорт сигналов в Excel
router.post('/signals', (req: Request, res: Response, next: NextFunction) => {
  exportController.exportSignalsToExcel(req, res)
    .catch(next);
});

// Экспорт сигналов в PDF (через Puppeteer)
router.post('/signals/pdf', (req: Request, res: Response, next: NextFunction) => {
  exportSignalsToPdfPuppeteer(req, res)
    .catch(next);
});

// Генерация опросных листов
router.post('/questionnaire', (req: Request, res: Response, next: NextFunction) => {
  exportController.generateQuestionnaire(req, res)
    .catch(next);
});

export default router; 
