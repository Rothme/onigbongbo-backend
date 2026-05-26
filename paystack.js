const axios = require('axios');
const { pool } = require('./db');
const PAYSTACK_BASE = 'https://api.paystack.co';
const headers = () => ({ Authorization: 'Bearer ' + process.env.PAYSTACK_SECRET_KEY, 'Content-Type': 'application/json' });
const initializePayment = async (accountId, invoiceId, amount, email, callbackUrl) => {
  const paymentRef = 'ONG-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6).toUpperCase();
  const payload = { email: email || accountId.toLowerCase() + '@onigbongbo.gov.ng', amount: Math.round(amount * 100), reference: paymentRef, callback_url: callbackUrl, metadata: { account_id: accountId, invoice_id: invoiceId, lga: 'onigbongbo' } };
  try {
    const response = await axios.post(PAYSTACK_BASE + '/transaction/initialize', payload, { headers: headers() });
    await pool.query('INSERT INTO payments (payment_ref, invoice_id, account_id, amount_paid, lga_amount, consulting_fee, status) VALUES ($1, $2, $3, $4, $5, $6, $7)', [paymentRef, invoiceId, accountId, amount, Math.round(amount * 0.95 * 100) / 100, Math.round(amount * 0.05 * 100) / 100, 'pending']);
    return { success: true, authorization_url: response.data.data.authorization_url, reference: paymentRef };
  } catch (err) {
    throw new Error('Payment initialization failed');
  }
};
const verifyPayment = async (reference) => {
  try {
    const response = await axios.get(PAYSTACK_BASE + '/transaction/verify/' + reference, { headers: headers() });
    const data = response.data.data;
    if (data.status === 'success') {
      const amount = data.amount / 100;
      const lgaAmount = Math.round(amount * 0.95 * 100) / 100;
      const consultingFee = Math.round(amount * 0.05 * 100) / 100;
      await pool.query('UPDATE payments SET status = $1, payment_channel = $2, paystack_reference = $3, paid_at = NOW(), lga_amount = $4, consulting_fee = $5 WHERE payment_ref = $6', ['success', data.channel, data.reference, lgaAmount, consultingFee, reference]);
      const payResult = await pool.query('SELECT * FROM payments WHERE payment_ref = $1', [reference]);
      if (payResult.rows.length > 0) {
        const payment = payResult.rows[0];
        await pool.query('UPDATE invoices SET status = $1 WHERE id = $2', ['paid', payment.invoice_id]);
        await pool.query('UPDATE payers SET status = $1, balance_due = 0, last_payment_date = TO_CHAR(NOW(), $2), last_payment_channel = $3, updated_at = NOW() WHERE account_id = $4', ['Compliant', 'Mon YYYY', data.channel, payment.account_id]);
      }
      return { success: true, data, lgaAmount, consultingFee };
    }
    return { success: false, message: 'Payment not successful' };
  } catch (err) {
    throw new Error('Payment verification failed');
  }
};
module.exports = { initializePayment, verifyPayment };