import { langOf } from './pushText';

// The password reset email, in the account's language. Accounts that never
// told us theirs get the language of the browser or phone that asked.
const TEXTS = {
  en: code => ({
    subject: 'LalaTask password reset code',
    text:
      `Your LalaTask password reset code is: ${code}\n\n` +
      `It expires in 15 minutes.\n\n` +
      `If you didn't request this, you can safely ignore this email.`,
  }),
  pt: code => ({
    subject: 'Código para criar uma nova senha no LalaTask',
    text:
      `Seu código para criar uma nova senha no LalaTask é: ${code}\n\n` +
      `Ele vale por 15 minutos.\n\n` +
      `Se você não pediu este código, pode ignorar este e-mail.`,
  }),
};

export default function resetEmail(user, code, requestLanguage) {
  return TEXTS[langOf({ locale: user.locale || requestLanguage })](code);
}
