import express, { Request, Response, NextFunction } from 'express';
import { authenticateToken } from '../middleware/auth';
import * as documentController from '../controllers/documentController';
import { sequelize } from '../config/database';
import { documentCompatibility } from './documentV2Routes';

const router = express.Router();

router.use(authenticateToken);
router.use(documentCompatibility(sequelize));

router.get('/', (req: Request, res: Response, next: NextFunction) => {
  documentController.listDocuments(req, res, next).catch(next);
});

router.post(
  '/',
  documentController.upload.single('file'),
  (req: Request, res: Response, next: NextFunction) => {
    documentController.createDocument(req, res, next).catch(next);
  }
);

router.get('/:id', (req: Request, res: Response, next: NextFunction) => {
  documentController.getDocument(req, res, next).catch(next);
});

router.get('/:id/versions', (req: Request, res: Response, next: NextFunction) => {
  documentController.listVersions(req, res, next).catch(next);
});

router.post(
  '/:id/versions',
  documentController.upload.single('file'),
  (req: Request, res: Response, next: NextFunction) => {
    documentController.uploadVersion(req, res, next).catch(next);
  }
);

router.get('/:id/versions/:versionId/download', (req: Request, res: Response, next: NextFunction) => {
  documentController.downloadVersion(req, res, next).catch(next);
});

router.get('/:id/versions/:versionId/comparison', (req: Request, res: Response, next: NextFunction) => {
  documentController.getVersionComparison(req, res, next).catch(next);
});

router.get('/:id/comparisons/:comparisonId', (req: Request, res: Response, next: NextFunction) => {
  documentController.getComparison(req, res, next).catch(next);
});

router.get('/:id/comparisons/:comparisonId/download', (req: Request, res: Response, next: NextFunction) => {
  documentController.downloadComparisonReport(req, res, next).catch(next);
});

router.delete('/:id', (req: Request, res: Response, next: NextFunction) => {
  documentController.deleteDocument(req, res, next).catch(next);
});

export default router;
