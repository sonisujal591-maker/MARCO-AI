import { Router, type Response } from 'express';
import { type AuthenticatedRequest, requireAuth } from './auth';
import { deleteVideoRecord, generateAiVideo, listUserVideoHistory } from './videoService';
import { ProviderFriendlyError } from './adapters/types';

export function createVideoRouter(): Router {
  const router = Router();

  router.post('/generate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const record = await generateAiVideo(userId, req.body);
      return res.json({ ok: true, video: record });
    } catch (err) {
      const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 500;
      const code = err instanceof ProviderFriendlyError ? err.code : 'VIDEO_ERROR';
      const message = err instanceof Error ? err.message : 'Video generation failed.';
      return res.status(statusCode).json({ error: message, code });
    }
  });

  router.get('/history', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const history = listUserVideoHistory(userId);
      return res.json({ ok: true, history });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load video history.';
      return res.status(500).json({ error: message, code: 'HISTORY_ERROR' });
    }
  });

  router.delete('/history/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.authUser!.id;
      const success = deleteVideoRecord(userId, req.params.id);
      if (!success) {
        return res.status(404).json({ error: 'Video record not found.', code: 'NOT_FOUND' });
      }
      return res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not delete video record.';
      return res.status(500).json({ error: message, code: 'DELETE_ERROR' });
    }
  });

  return router;
}
