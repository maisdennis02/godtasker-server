import { Router, text } from 'express';

import authMiddleware from './app/middlewares/auth';
import {
  aiLimiter,
  authLimiter,
  missionCreateLimiter,
  missionDraftDailyLimiter,
  missionDraftLimiter,
  missionWriteLimiter,
  siteCountLimiter,
} from './app/middlewares/rateLimit';

import DashboardController from './app/controllers/DashboardController';
import FileController from './app/controllers/FileController';
import MarketingStatsController from './app/controllers/MarketingStatsController';
import SiteCountController from './app/controllers/SiteCountController';
import MissionDraftController from './app/controllers/MissionDraftController';
import MissionBoardController from './app/controllers/MissionBoardController';
import LinkTaskController from './app/controllers/LinkTaskController';

import MessageController from './app/controllers/Message/MessageController';
import MessageUserController from './app/controllers/Message/MessageUserController';
import MessageWorkerController from './app/controllers/Message/MessageWorkerController';
import MessageNotificationController from './app/controllers/Message/MessageNotificationController';
import ChatMessageController from './app/controllers/Message/ChatMessageController';

import OfferingController from './app/controllers/OfferingController';
import GoogleSessionController from './app/controllers/GoogleSessionController';
import AppleSessionController from './app/controllers/AppleSessionController';
import PasswordResetController from './app/controllers/PasswordResetController';
import SessionController from './app/controllers/SessionController';
import SignatureController from './app/controllers/SignatureController';

import TaskApproveController from './app/controllers/Task/TaskApproveController';
import TaskCancelController from './app/controllers/Task/TaskCancelController';
import TaskConfirmController from './app/controllers/Task/TaskConfirmController';
import TaskReopenController from './app/controllers/Task/TaskReopenController';
import TaskController from './app/controllers/Task/TaskController';
import TaskDetailController from './app/controllers/Task/TaskDetailController';
import TaskDraftController from './app/controllers/Task/TaskDraftController';
import TaskReviveController from './app/controllers/Task/TaskReviveController';
import TaskStatusController from './app/controllers/Task/TaskStatusController';
import TaskUserCanceledController from './app/controllers/Task/TaskUserCanceledController';
import TaskUserCountController from './app/controllers/Task/TaskUserCountController';
import TaskUserFinishedController from './app/controllers/Task/TaskUserFinishedController';
import TaskSearchController from './app/controllers/Task/TaskSearchController';
import TaskUserUnfinishedController from './app/controllers/Task/TaskUserUnfinishedController';
import TaskWorkerNotificationController from './app/controllers/Task/TaskWorkerNotificationController';
import TaskWorkerSubtaskNotificationController from './app/controllers/Task/TaskWorkerSubtaskNotificationController';
import TaskWorkerFinishedController from './app/controllers/Task/TaskWorkerFinishedController';
import TaskWorkerUnfinishedController from './app/controllers/Task/TaskWorkerUnfinishedController';
import TaskWorkerCanceledController from './app/controllers/Task/TaskWorkerCanceledController';
import TaskWorkerCountController from './app/controllers/Task/TaskWorkerCountController';

import UserController from './app/controllers/User/UserController';
import UserBlockController from './app/controllers/User/UserBlockController';
import UserUnblockController from './app/controllers/User/UserUnblockController';
import UserFlagController from './app/controllers/User/UserFlagController';
import UserFollowingController from './app/controllers/User/UserFollowingController';
import UserFollowingCountController from './app/controllers/User/UserFollowingCountController';
import UserFollowingIndividualController from './app/controllers/User/UserFollowingIndividualController';
import UserFollowersController from './app/controllers/User/UserFollowersController';
import UserProfileController from './app/controllers/User/UserProfileController';
import UserListIndividualController from './app/controllers/User/UserListIndividualController';
import UserNotificationController from './app/controllers/User/UserNotificationController';

import { countAttempt } from './lib/authWatch';
import { monitor } from './lib/health';

const routes = new Router();

// ─── Health check (public; used by the host's uptime/health probe) ───────────
// Always 200 while the process is up: a refused credential is no reason for the
// host to restart us. An outside uptime monitor can look for `"failing":[]`.
routes.get('/health', (req, res) =>
  res.json({
    status: 'ok',
    commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
    failing: monitor.failing(),
    services: monitor.states(),
  })
);

// ─── Public routes (rate-limited against credential stuffing) ────────────────
routes.post('/sessions', countAttempt('signin_password'), authLimiter, SessionController.store);
routes.post('/sessions/google', countAttempt('signin_google'), authLimiter, GoogleSessionController.store);
routes.post('/sessions/apple', countAttempt('signin_apple'), authLimiter, AppleSessionController.store);
routes.post('/users', countAttempt('signup'), authLimiter, UserController.store);
routes.post('/password/forgot', countAttempt('password_reset'), authLimiter, PasswordResetController.store);
routes.post('/password/reset', countAttempt('password_reset'), authLimiter, PasswordResetController.update);

// Public image proxy: streams private S3 objects so <img src> works (a browser
// image request can't carry the auth header). Object keys aren't secrets.
routes.get('/files/raw/:key', FileController.raw);

// Missions by link (lalatask.com/missao): no account on either side. The link
// token grants view + ticking; the X-Owner-Token header grants edit/delete.
routes.post('/missions', missionCreateLimiter, MissionBoardController.store);
// Fill the create form from one typed or dictated message (paid AI call).
routes.post(
  '/missions/draft',
  missionDraftLimiter,
  missionDraftDailyLimiter,
  MissionDraftController.store
);
routes.get('/missions/:token', MissionBoardController.show);
routes.put('/missions/:token', missionWriteLimiter, MissionBoardController.update);
routes.delete('/missions/:token', missionWriteLimiter, MissionBoardController.delete);
routes.put(
  '/missions/:token/items/:itemId/done',
  missionWriteLimiter,
  MissionBoardController.setDone
);
routes.delete(
  '/missions/:token/items/:itemId/done',
  missionWriteLimiter,
  MissionBoardController.setDone
);

// Anonymous website totals (text/plain, so the browser's beacon needs no CORS
// preflight) and the owner's summary of them.
routes.post('/c', siteCountLimiter, text({ limit: '1kb' }), SiteCountController.store);
routes.get('/stats/marketing', MarketingStatsController.index);

// ─── Auth gate ──────────────────────────────────────────────────────────────
routes.use(authMiddleware);

// ─── Dashboard ──────────────────────────────────────────────────────────────
routes.get('/dashboard/:id', DashboardController.index);

// ─── Files ──────────────────────────────────────────────────────────────────
routes.post('/files', FileController.store);
routes.post('/files/audio', FileController.storeAudio);
routes.get('/files', FileController.index);

// ─── Messages ───────────────────────────────────────────────────────────────
routes.post('/messages', MessageController.store);
routes.post('/messages/notification/:id', MessageNotificationController.store);
routes.get('/messages', MessageController.index);
routes.get('/messages/user', MessageUserController.index);
routes.get('/messages/worker', MessageWorkerController.index);
// Real-time chat (threaded message bodies on top of the conversation header)
routes.post('/messages/start', ChatMessageController.start);
routes.get('/messages/:chatId/thread', ChatMessageController.index);
routes.post('/messages/:chatId/send', ChatMessageController.store);
routes.post('/messages/:chatId/read', ChatMessageController.read);
routes.put('/messages/:id', MessageController.update);
routes.delete('/messages/:id', MessageController.delete);

// ─── Offerings (profile task offerings; request spawns a task) ───────────────
routes.post('/offerings', OfferingController.store);
routes.get('/offerings', OfferingController.index);
routes.get('/offerings/feed', OfferingController.feed);
routes.post('/offerings/:id/request', OfferingController.request);
routes.put('/offerings/:id', OfferingController.update);
routes.delete('/offerings/:id', OfferingController.delete);

// ─── Signatures ─────────────────────────────────────────────────────────────
routes.post('/signatures', SignatureController.store);
routes.get('/signatures', SignatureController.index);

// ─── Tasks ──────────────────────────────────────────────────────────────────
routes.post('/tasks', TaskController.store);
// Sent by link to someone without an account (one mission board per task)
routes.post('/link-tasks', missionCreateLimiter, LinkTaskController.store);
routes.get('/link-tasks', LinkTaskController.index);
routes.put('/link-tasks/:id/renew', missionWriteLimiter, LinkTaskController.renew);
routes.put('/link-tasks/:id/cancel', missionWriteLimiter, LinkTaskController.cancel);
// AI: fill the new-task form from one message (creates nothing)
routes.post('/tasks/draft', aiLimiter, TaskDraftController.store);
routes.get('/tasks', TaskController.index);
// Received (I am the assignee)
routes.get('/tasks/finished', TaskWorkerFinishedController.index);
routes.get('/tasks/unfinished', TaskWorkerUnfinishedController.index);
routes.get('/tasks/canceled', TaskWorkerCanceledController.index);
routes.get('/tasks/count', TaskWorkerCountController.index);
routes.get('/tasks/search', TaskSearchController.index);
routes.get('/tasks/:id/details', TaskDetailController.index);
// Sent (I am the requester)
routes.get('/tasks/user/canceled', TaskUserCanceledController.index);
routes.get('/tasks/user/unfinished', TaskUserUnfinishedController.index);
routes.get('/tasks/user/finished', TaskUserFinishedController.index);
routes.get('/tasks/user/count', TaskUserCountController.index);
routes.put('/tasks/confirm/:id', TaskConfirmController.update);
routes.put('/tasks/:id', TaskController.update);
routes.put(
  '/tasks/:id/notification/worker',
  TaskWorkerNotificationController.update
);
routes.put(
  '/tasks/:id/notification/worker/subtask',
  TaskWorkerSubtaskNotificationController.update
);
routes.put('/tasks/:id/approve', TaskApproveController.update);
routes.put('/tasks/:id/reopen', TaskReopenController.update);
routes.put('/tasks/:id/cancel', TaskCancelController.update);
routes.put('/tasks/:id/revive', TaskReviveController.update);
routes.put('/tasks/:id/status', TaskStatusController.update);
routes.delete('/tasks/:id', TaskController.delete);

// ─── Users ──────────────────────────────────────────────────────────────────
routes.get('/users', UserController.index);
routes.post('/users/following', UserFollowingController.store);
routes.get('/users/block', UserBlockController.index);
routes.get('/users/flag', UserFlagController.index);
routes.get('/users/following', UserFollowingController.index);
routes.get('/users/following/count', UserFollowingCountController.index);
routes.get(
  '/users/following/individual',
  UserFollowingIndividualController.index
);
routes.get('/users/followers', UserFollowersController.index);
routes.get('/users/followers/count', UserFollowersController.count);
routes.get('/users/:id/profile', UserProfileController.index);
routes.get('/users/:id', UserListIndividualController.index);
routes.put('/users', UserController.update);
routes.put('/users/block', UserBlockController.update);
routes.put('/users/flag', UserFlagController.update);
routes.put('/users/unblock', UserUnblockController.update);
routes.put('/users/following', UserFollowingController.update);
// Old name for PUT /users, kept for the API console.
routes.put('/users/no-photo', UserController.update);
routes.put('/users/notifications/:id', UserNotificationController.update);
routes.delete('/users/:id', UserController.delete);

export default routes;
