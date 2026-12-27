import User from '../app/models/User';
import logger from './logger';
import sendMail from './mail';
import { sendPush } from './push';

// What each service means to the people using the app, and where to fix it.
const SERVICES = {
  database: ['Banco de dados', 'O app inteiro depende dele. Veja o painel do Neon.'],
  email: ['E-mail', 'O código de recuperar senha não chega. Veja a chave e o domínio no Resend.'],
  ai: ['Preencher com IA', 'O botão responde "indisponível". Veja a chave e o saldo na Anthropic.'],
  storage: ['Fotos e áudios', 'Envio e exibição de arquivos falham. Veja as chaves da AWS (S3).'],
  push: ['Notificações no celular', 'Ninguém recebe aviso de tarefa ou mensagem. Veja a chave do Firebase.'],
  push_ios: [
    'Notificações no iPhone',
    'Nenhum iPhone recebe aviso. Veja a chave APNs (.p8) no Firebase, em Cloud Messaging.',
  ],
  google_keys: ['Login com Google', 'Quem usa Google não entra. Veja GOOGLE_CLIENT_IDS no Render.'],
  apple_keys: ['Login com Apple', 'Quem usa Apple não entra. Veja APPLE_CLIENT_IDS no Render.'],
  signin_password: ['Login com senha', 'Veja os logs do servidor no Render.'],
  signin_google: ['Login com Google', 'Veja o cliente OAuth no Google Cloud e os logs no Render.'],
  signin_apple: ['Login com Apple', 'Veja APPLE_CLIENT_IDS e os logs no Render.'],
  signup: ['Cadastro', 'Veja os logs do servidor no Render.'],
  password_reset: ['Recuperar senha', 'Veja os logs do servidor no Render.'],
};

export function alertText({ service, state, reason }) {
  const [label, hint] = SERVICES[service] || [service, ''];
  if (state === 'ok') {
    return {
      subject: `LalaTask: ${label} voltou`,
      text: `${label} voltou a funcionar.`,
    };
  }
  return {
    subject: `LalaTask: ${label} com falha`,
    text: `${label} com falha: ${reason || 'motivo desconhecido'}.\n\n${hint}\n\nEste aviso se repete a cada 24 horas enquanto a falha durar.`,
  };
}

// The push token of the owner's own LalaTask account, remembered so an alert
// about the database can still go out.
let ownerToken = null;

async function pushToOwner(email, { subject, text }) {
  try {
    const owner = await User.findOne({ where: { email } });
    ownerToken = owner?.notification_token || null;
  } catch {
    // Database down: use the token from last time.
  }
  if (!ownerToken) return false;
  const body = text.split('\n')[0];
  return sendPush({
    notification: { title: subject, body },
    data: { channelId: 'godtaskerChannel01', title: subject, message: body },
    android: { notification: { sound: 'default' } },
    apns: { payload: { aps: { sound: 'default' } } },
    token: ownerToken,
  });
}

// Two independent channels, so an outage of one is reported by the other:
// email to ALERT_EMAIL, and a push to the LalaTask account with that email.
export async function notifyOwner(alert) {
  const to = process.env.ALERT_EMAIL;
  if (!to) {
    logger.error({ service: alert.service }, '[monitor] ALERT_EMAIL not set: nobody was told');
    return false;
  }
  const message = alertText(alert);
  const results = await Promise.allSettled([
    sendMail({ to, ...message }),
    pushToOwner(to, message),
  ]);
  results
    .filter(r => r.status === 'rejected')
    .forEach(r => logger.error({ err: r.reason }, '[monitor] alert channel failed'));
  const delivered = results.some(r => r.status === 'fulfilled' && r.value);
  if (!delivered) {
    logger.error({ service: alert.service }, '[monitor] no alert channel worked');
  }
  return delivered;
}
