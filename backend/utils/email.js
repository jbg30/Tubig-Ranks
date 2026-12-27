import { Resend } from 'resend';

let resend;
const getResend = () => {
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
};

// Resend's shared sandbox sender; swap for a verified domain address once one is set up.
const FROM_ADDRESS = () => process.env.EMAIL_FROM || 'onboarding@resend.dev';

// Resend reports a rejected email in the result instead of throwing.
const send = async (message) => {
  const { error } = await getResend().emails.send({ from: FROM_ADDRESS(), ...message });
  if (error) throw new Error(error.message);
};

const escapeHtml = (text) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const sendVerificationEmail = async (toEmail, verifyUrl) => {
  await send({
    to: toEmail,
    subject: 'Verify your Tubig Ranks email',
    html: `<p>Confirm your email to secure your account.</p><p><a href="${verifyUrl}">${verifyUrl}</a></p><p>This link expires in 24 hours.</p>`,
  });
};

export const sendPasswordResetEmail = async (toEmail, resetUrl, username) => {
  await send({
    to: toEmail,
    subject: 'Reset your Tubig Ranks password',
    html: `<p>Your username is <strong>${escapeHtml(username)}</strong>.</p><p>Click below to reset your password.</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>This link expires in 1 hour. If you didn't request this, ignore this email.</p>`,
  });
};
