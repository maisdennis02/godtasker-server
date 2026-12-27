import firebaseAdmin from 'firebase-admin';

import { monitor } from './health';
import logger from './logger';
import { classifyPush } from './serviceChecks';

// The device Apple last refused us for: a later success there proves the fix.
let refusedToken = null;

// Every push goes through here, so a broken credential raises the alarm from
// the first real message it swallows. Never throws: a push is a courtesy, not
// part of the request. Resolves to whether FCM accepted it.
export async function sendPush(message) {
  if (firebaseAdmin.apps.length === 0) return false;
  try {
    await firebaseAdmin.messaging().send(message);
  } catch (err) {
    logger.error({ err }, 'FCM send failed');
    const result = classifyPush(err);
    if (result.service === 'push_ios') refusedToken = message.token;
    // A dead device or a hiccup says nothing about the service.
    if (result.state === 'fail') await monitor.report(result.service, result);
    return false;
  }
  if (message.token === refusedToken) {
    refusedToken = null;
    await monitor.report('push_ios', { state: 'ok' });
  }
  return true;
}
