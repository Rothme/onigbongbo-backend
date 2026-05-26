const twilio = require('twilio');
const { pool } = require('./db');
const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const generateOTP = () => Math.floor(1000 + Math.random() * 9000).toString();
const sendOTP = async (accountId, phoneNumber) => {
  const otp = generateOTP();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await pool.query('UPDATE otps SET is_used = true WHERE account_id = $1 AND is_used = false', [accountId]);
  await pool.query('INSERT INTO otps (account_id, phone_number, otp_code, expires_at) VALUES ($1, $2, $3, $4)', [accountId, phoneNumber, otp, expiresAt]);
  const message = 'Onigbongbo LCDA Revenue Portal' + '\n\n' + 'Your verification code is: ' + otp + '\n\nExpires in 10 minutes. Do not share.';
  try {
    await client.messages.create({ body: message, from: process.env.TWILIO_PHONE_NUMBER, to: phoneNumber });
    await pool.query('INSERT INTO notification_log (account_id, phone_number, message_type, channel, status) VALUES ($1, $2, $3, $4, $5)', [accountId, phoneNumber, 'otp', 'sms', 'sent']);
    return { success: true };
  } catch (err) {
    await pool.query('INSERT INTO notification_log (account_id, phone_number, message_type, channel, status) VALUES ($1, $2, $3, $4, $5)', [accountId, phoneNumber, 'otp', 'sms', 'failed']);
    throw new Error('Failed to send OTP');
  }
};
const verifyOTP = async (accountId, otpCode) => {
  const result = await pool.query('SELECT * FROM otps WHERE account_id = $1 AND otp_code = $2 AND is_used = false AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1', [accountId, otpCode]);
  if (result.rows.length === 0) return { valid: false, message: 'Invalid or expired OTP' };
  await pool.query('UPDATE otps SET is_used = true WHERE id = $1', [result.rows[0].id]);
  return { valid: true };
};
module.exports = { sendOTP, verifyOTP };