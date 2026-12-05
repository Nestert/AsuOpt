import express, { Request, Response, NextFunction } from 'express';
import { authenticateToken } from '../middleware/auth';
import * as documentController from '../controllers/documentController';

import * as annotationController from '../controllers/documentAnnotationController';
import * as remarkController from '../controllers/documentRemarkController';
import * as pageController from '../controllers/documentPageController';
import * as controlController from '../controllers/documentControlController';
import * as reviewController from '../controllers/documentReviewController';

const router = express.Router();

router.use(authenticateToken);
router.get('/page', (req,res,next)=>{pageController.listDocumentPage(req,res).catch(next);});
router.get('/control-board-page', (req,res,next)=>{pageController.controlBoardPage(req,res).catch(next);});
router.get('/control-board', (req, res, next) => { controlController.controlBoard(req, res).catch(next); });
router.get('/:id/remarks', (req, res, next) => { remarkController.listRemarks(req, res).catch(next); });
router.put('/:id/remarks/:annotationId/assignee', (req, res, next) => { remarkController.assignRemark(req, res).catch(next); });
router.post('/:id/remarks/:annotationId/correction', (req, res, next) => { remarkController.proposeCorrection(req, res).catch(next); });
router.post('/:id/remarks/:annotationId/verify', (req, res, next) => { remarkController.verifyRemark(req, res).catch(next); });
router.get('/:id/versions/:versionId/pages/:page', (req, res, next) => { annotationController.previewPage(req, res).catch(next); });
router.get('/:id/versions/:versionId/pages/:page/annotations', (req, res, next) => { annotationController.listAnnotations(req, res).catch(next); });
router.post('/:id/versions/:versionId/pages/:page/annotations', (req, res, next) => { annotationController.createAnnotation(req, res).catch(next); });

router.get('/review-users', (req, res, next) => { reviewController.listReviewUsers(req, res).catch(next); });
router.get('/:id/versions/:versionId/review', (req, res, next) => { reviewController.getReview(req, res).catch(next); });
router.put('/:id/versions/:versionId/review', (req, res, next) => { reviewController.saveReview(req, res).catch(next); });
router.post('/:id/versions/:versionId/review/decision', (req, res, next) => { reviewController.decideReview(req, res).catch(next); });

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

