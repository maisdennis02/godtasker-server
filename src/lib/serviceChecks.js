import { GetObjectCommand } from '@aws-sdk/client-s3';
import firebaseAdmin from 'firebase-admin';

import s3 from '../config/s3';
import googleConfig from '../config/google';
import appleConfig from '../config/apple';
import File from '../app/models/File';
import User from '../app/models/User';
import { APPLE_KEYS_URL } from './appleIdentity';
import { countTokens } from './anthropic';

// One canary per external dependency: a free call with no side effect that
// proves our credential still works, without waiting for a user to hit it.
const ok = { state: 'ok' };
const fail = reason => ({ state: 'fail', reason });
const inconclusive = reason => ({ state: 'inconclusive', reason });

// A blank setting is normal on a developer's machine and an outage in production.
const missing = names =>
  process.env.NODE_ENV === 'production'
    ? fail(`falta configurar ${names} no Render`)
    : { state: 'off' };

// ─── Resend ─────────────────────────────────────────────────────────────────
export function classifyResend(status, body, mailFrom) {
  // A send-only key may not list domains, but being told so proves it is valid.
  if (body?.name === 'restricted_api_key') return ok;
  // `name` marks an answer from Resend itself, not from a proxy in the way.
  const refused = body?.name && (status === 401 || status === 403);
  if (refused || /api key is invalid/i.test(body?.message || '')) {
    return fail(`o Resend recusou a chave (${status})`);
  }
  if (status !== 200 || !Array.isArray(body?.data)) return inconclusive(`Resend HTTP ${status}`);
  const domain = /@([^>\s]+)/.exec(mailFrom)?.[1]?.toLowerCase();
  const entry = body.data.find(d => domain === d.name || domain?.endsWith(`.${d.name}`));
  if (!entry) return fail(`o domínio ${domain} não está no Resend`);
  return entry.status === 'verified'
    ? ok
    : fail(`o domínio ${entry.name} não está verificado no Resend (${entry.status})`);
}

async function email() {
  const { RESEND_API_KEY, MAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !MAIL_FROM) return missing('RESEND_API_KEY e MAIL_FROM');
  const res = await fetch('https://api.resend.com/domains', {
    headers: { Authorization: `Bearer ${RESEND_API_KEY}` },
    signal: AbortSignal.timeout(15000),
  });
  return classifyResend(res.status, await res.json().catch(() => null), MAIL_FROM);
}

// ─── Claude API ─────────────────────────────────────────────────────────────
// Also used on the errors of real drafts, which are the only calls that notice
// an empty balance.
export function classifyAi(err) {
  const status = err?.status;
  if (status === 401 || status === 403) return fail(`a Anthropic recusou a chave (${status})`);
  if (status === 404) return fail('o modelo configurado não existe mais (404)');
  if (status === 400 && /credit balance|usage limit/i.test(err.message || '')) {
    return fail('a conta da Anthropic está sem saldo ou no limite de uso');
  }
  return inconclusive(`Anthropic: ${status || err?.message}`);
}

async function ai() {
  if (!process.env.ANTHROPIC_API_KEY) return missing('ANTHROPIC_API_KEY');
  try {
    await countTokens();
    return ok;
  } catch (err) {
    return classifyAi(err);
  }
}

// ─── S3 ─────────────────────────────────────────────────────────────────────
const S3_REFUSED = [
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'NoSuchBucket',
  'AccessDenied',
  'PermanentRedirect',
];

// `real` says the key belongs to a file we stored: reading a made-up key may
// answer AccessDenied even with a good credential.
export function classifyStorage(err, real) {
  const code = err?.name;
  if (code === 'NoSuchKey' || (code === 'AccessDenied' && !real)) return ok;
  if (S3_REFUSED.includes(code)) return fail(`a AWS recusou o acesso ao S3 (${code})`);
  return inconclusive(`S3: ${code}`);
}

async function storage() {
  const { AWS_BUCKET, AWS_KEY_ID, AWS_SECRET_ACCESS_KEY } = process.env;
  if (!AWS_BUCKET || !AWS_KEY_ID || !AWS_SECRET_ACCESS_KEY) return missing('AWS_*');
  const last = await File.findOne({ order: [['id', 'DESC']] });
  try {
    const obj = await s3.send(
      new GetObjectCommand({
        Bucket: AWS_BUCKET,
        Key: last?.name || 'canary',
        Range: 'bytes=0-0',
      })
    );
    obj.Body?.destroy?.();
    return ok;
  } catch (err) {
    return classifyStorage(err, !!last?.name);
  }
}

// ─── Firebase Cloud Messaging ───────────────────────────────────────────────
export function classifyPush(err) {
  const code = err?.code || '';
  // Only the made-up device was refused, so the credential was accepted.
  if (/invalid-argument|registration-token|invalid-recipient/.test(code)) return ok;
  // Firebase is fine, but Apple refuses the APNs key we gave it.
  if (/third-party-auth/.test(code)) {
    return { ...fail(`a Apple recusou a chave APNs (${code})`), service: 'push_ios' };
  }
  if (/authentication|credential|mismatched/.test(code)) {
    return { ...fail(`o Firebase recusou a credencial (${code})`), service: 'push' };
  }
  return inconclusive(`Firebase: ${code || err?.message}`);
}

async function push() {
  if (firebaseAdmin.apps.length === 0) return missing('FCM_*');
  try {
    // Second argument: dry run, nothing is delivered.
    await firebaseAdmin.messaging().send({ token: 'canary' }, true);
    return ok;
  } catch (err) {
    return classifyPush(err);
  }
}

// A dry run is accepted even when Apple refuses our key, so this one is real: a
// silent push, with nothing to show, to the owner's own iPhone. Without one,
// only real messages can tell (lib/push.js).
async function pushIos() {
  const email = process.env.ALERT_EMAIL;
  if (!email || firebaseAdmin.apps.length === 0) return null;
  const owner = await User.findOne({ where: { email } });
  if (!owner?.notification_token || owner.last_client !== 'ios') return null;
  try {
    await firebaseAdmin.messaging().send({
      token: owner.notification_token,
      data: { canary: '1' },
      apns: {
        headers: { 'apns-push-type': 'background', 'apns-priority': '5' },
        payload: { aps: { contentAvailable: true } },
      },
    });
    return ok;
  } catch (err) {
    const result = classifyPush(err);
    return result.service === 'push_ios' ? result : null;
  }
}

// ─── Google / Apple sign-in ─────────────────────────────────────────────────
// Neither uses a secret of ours, so there is no credential to try: this covers
// the setting and the public keys tokens are verified with. A rejected client
// shows up in real attempts instead (lib/authWatch.js).
const signInKeys = (clientIds, setting, url) => async () => {
  if (clientIds.length === 0) return missing(setting);
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  return res.ok ? ok : inconclusive(`${url} HTTP ${res.status}`);
};

async function database() {
  try {
    await User.sequelize.query('SELECT 1');
    return ok;
  } catch (err) {
    return fail(`sem conexão (${err.name})`);
  }
}

export const checks = {
  database,
  email,
  ai,
  storage,
  push,
  push_ios: pushIos,
  google_keys: signInKeys(
    googleConfig.clientIds,
    'GOOGLE_CLIENT_IDS',
    'https://www.googleapis.com/oauth2/v3/certs'
  ),
  apple_keys: signInKeys(appleConfig.clientIds, 'APPLE_CLIENT_IDS', APPLE_KEYS_URL),
};
