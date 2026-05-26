require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool, createTables } = require('./db');
const { sendOTP, verifyOTP } = require('./otp');
const { initializePayment, verifyPayment } = require('./paystack');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: ['https://onigbongbo-pay.pages.dev','https://onigbongbo-admin.pages.dev','http://localhost:3000'], credentials: true }));
app.use(express.json({ limit: '10mb' }));

const auth = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET || 'lcda_secret_2026'); next(); }
  catch { return res.status(401).json({ error: 'Invalid token' }); }
};

app.get('/', (req, res) => res.json({ status: 'ok', service: 'Onigbongbo LCDA Revenue API', version: '1.0.0' }));

app.post('/api/payer/lookup', async (req, res) => {
  const { account_id } = req.body;
  if (!account_id) return res.status(400).json({ error: 'Account ID required' });
  try {
    const result = await pool.query('SELECT id, account_id, business_name, category, region, address, phone_number, status FROM payers WHERE account_id = $1 AND is_active = true', [account_id.trim().toUpperCase()]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Account not found. Please check your Account ID or visit the LCDA office.' });
    const payer = result.rows[0];
    const phone = payer.phone_number || '';
    const masked = phone.length > 6 ? phone.slice(0, 4) + ' *** ' + phone.slice(-4) : '*** ***';
    res.json({ success: true, account_id: payer.account_id, business_name: payer.business_name, region: payer.region, masked_phone: masked });
  } catch (err) { res.status(500).json({ error: 'Server error. Please try again.' }); }
});

app.post('/api/payer/send-otp', async (req, res) => {
  const { account_id } = req.body;
  if (!account_id) return res.status(400).json({ error: 'Account ID required' });
  try {
    const result = await pool.query('SELECT account_id, phone_number FROM payers WHERE account_id = $1 AND is_active = true', [account_id.trim().toUpperCase()]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Account not found' });
    await sendOTP(result.rows[0].account_id, result.rows[0].phone_number);
    res.json({ success: true, message: 'OTP sent to your registered phone number' });
  } catch (err) { res.status(500).json({ error: err.message || 'Failed to send OTP' }); }
});

app.post('/api/payer/verify-otp', async (req, res) => {
  const { account_id, otp_code } = req.body;
  if (!account_id || !otp_code) return res.status(400).json({ error: 'Account ID and OTP required' });
  try {
    const otpResult = await verifyOTP(account_id.trim().toUpperCase(), otp_code.trim());
    if (!otpResult.valid) return res.status(400).json({ error: otpResult.message });
    const payerResult = await pool.query('SELECT * FROM payers WHERE account_id = $1', [account_id.trim().toUpperCase()]);
    const payer = payerResult.rows[0];
    let invoiceResult = await pool.query('SELECT i.*, json_agg(json_build_object(' + "'name'" + ', ii.name, ' + "'amount'" + ', ii.amount)) as items FROM invoices i LEFT JOIN invoice_items ii ON ii.invoice_id = i.id WHERE i.account_id = $1 AND i.status = ' + "'pending'" + ' GROUP BY i.id ORDER BY i.created_at DESC LIMIT 1', [payer.account_id]);
    let invoice = invoiceResult.rows.length === 0 ? await generateInvoice(payer) : invoiceResult.rows[0];
    const sessionToken = jwt.sign({ account_id: payer.account_id, invoice_id: invoice.id }, process.env.JWT_SECRET || 'lcda_secret_2026', { expiresIn: '15m' });
    res.json({ success: true, session_token: sessionToken, payer: { account_id: payer.account_id, business_name: payer.business_name, address: payer.address, category: payer.category, region: payer.region }, invoice: { id: invoice.id, ref: invoice.invoice_ref, due_date: invoice.due_date, total: parseFloat(invoice.amount), items: invoice.items?.filter(i => i && i.name) || [] } });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error. Please try again.' }); }
});

const generateInvoice = async (payer) => {
  const levyMap = { 'Retail — Grade A': [{n:'Annual Business Levy',a:32000},{n:'Signage Levy',a:8500},{n:'Environmental Fee',a:4500}], 'Retail — Grade B': [{n:'Annual Business Levy',a:18000},{n:'Environmental Fee',a:3500}], 'Food & Beverage': [{n:'Annual Business Levy',a:15000},{n:'Health & Sanitation Fee',a:5000}], 'Pharmacy & Health': [{n:'Annual Business Levy',a:28000},{n:'Health Premises Permit',a:12000}], 'Professional Services': [{n:'Annual Business Levy',a:22000},{n:'Signage Levy',a:5000}], 'Hospitality': [{n:'Annual Business Levy',a:45000},{n:'Entertainment Permit',a:15000}], 'Residential': [{n:'Tenement Rate',a:18000},{n:'Refuse Collection Fee',a:3500}], 'General Trading': [{n:'Annual Business Levy',a:12000},{n:'Environmental Fee',a:3000}] };
  const items = levyMap[payer.category] || [{n:'Annual Business Levy',a:15000}];
  const total = items.reduce((s,i) => s+i.a, 0);
  const ref = 'DEM-' + new Date().getFullYear() + '-' + Math.floor(10000+Math.random()*90000);
  const dueDate = new Date(); dueDate.setDate(dueDate.getDate()+30);
  const invResult = await pool.query('INSERT INTO invoices (invoice_ref, account_id, payer_id, levy_type, amount, due_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [ref, payer.account_id, payer.id, 'Annual Statutory Levies', total, dueDate, 'pending']);
  const invoice = invResult.rows[0];
  for (const item of items) await pool.query('INSERT INTO invoice_items (invoice_id, name, amount) VALUES ($1,$2,$3)', [invoice.id, item.n, item.a]);
  await pool.query('UPDATE payers SET balance_due = $1, status = $2, updated_at = NOW() WHERE account_id = $3', [total, 'Overdue', payer.account_id]);
  invoice.items = items.map(i => ({ name: i.n, amount: i.a }));
  invoice.amount = total;
  return invoice;
};

app.post('/api/payer/pay', async (req, res) => {
  const { session_token, email } = req.body;
  if (!session_token) return res.status(400).json({ error: 'Session token required' });
  try {
    const decoded = jwt.verify(session_token, process.env.JWT_SECRET || 'lcda_secret_2026');
    const invoiceResult = await pool.query('SELECT * FROM invoices WHERE id = $1 AND account_id = $2', [decoded.invoice_id, decoded.account_id]);
    if (invoiceResult.rows.length === 0) return res.status(404).json({ error: 'Invoice not found' });
    const invoice = invoiceResult.rows[0];
    const callbackUrl = (process.env.FRONTEND_URL || 'https://onigbongbo-pay.pages.dev') + '?verify=true';
    const payment = await initializePayment(decoded.account_id, decoded.invoice_id, parseFloat(invoice.amount), email, callbackUrl);
    res.json(payment);
  } catch (err) { res.status(500).json({ error: err.message || 'Payment failed' }); }
});

app.get('/api/payer/verify-payment', async (req, res) => {
  const { reference } = req.query;
  if (!reference) return res.status(400).json({ error: 'Reference required' });
  try {
    const result = await verifyPayment(reference);
    if (result.success) {
      const payResult = await pool.query('SELECT p.*, py.business_name, py.address, py.region FROM payments p LEFT JOIN payers py ON py.account_id = p.account_id WHERE p.payment_ref = $1', [reference]);
      res.json({ success: true, payment: payResult.rows[0], lga_amount: result.lgaAmount, consulting_fee: result.consultingFee });
    } else { res.status(400).json({ success: false, message: result.message }); }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  try {
    const result = await pool.query('SELECT * FROM admin_users WHERE username = $1 AND is_active = true', [username.toLowerCase().trim()]);
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    await pool.query('UPDATE admin_users SET last_login = NOW() WHERE id = $1', [user.id]);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role, region: user.region }, process.env.JWT_SECRET || 'lcda_secret_2026', { expiresIn: '8h' });
    res.json({ success: true, token, user: { username: user.username, full_name: user.full_name, role: user.role, region: user.region } });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

app.post('/api/admin/payers/import', auth, async (req, res) => {
  const { payers } = req.body;
  if (!payers || !Array.isArray(payers)) return res.status(400).json({ error: 'Payers array required' });
  let inserted = 0, updated = 0, errors = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const p of payers) {
      if (!p.account_id || !p.business_name) { errors++; continue; }
      try {
        const r = await client.query('INSERT INTO payers (account_id, business_name, category, region, address, phone_number, status, balance_due, last_payment_date, last_payment_channel) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (account_id) DO UPDATE SET business_name=EXCLUDED.business_name, category=EXCLUDED.category, region=EXCLUDED.region, address=EXCLUDED.address, phone_number=EXCLUDED.phone_number, status=EXCLUDED.status, balance_due=EXCLUDED.balance_due, updated_at=NOW() RETURNING (xmax=0) AS inserted', [p.account_id?.toString().trim().toUpperCase(), p.business_name?.toString().trim(), p.category?.toString().trim()||'General Trading', p.region?.toString().trim()||'Onigbongbo', p.address?.toString().trim()||'', p.phone_number?.toString().trim()||'', p.status?.toString().trim()||'Pending', parseFloat(p.balance_due)||0, p.last_payment_date?.toString()||'—', p.last_payment_channel?.toString()||'—']);
        r.rows[0].inserted ? inserted++ : updated++;
      } catch { errors++; }
    }
    await client.query('COMMIT');
    res.json({ success: true, inserted, updated, errors, total: payers.length });
  } catch (err) { await client.query('ROLLBACK'); res.status(500).json({ error: 'Import failed' }); }
  finally { client.release(); }
});

app.get('/api/admin/payers', auth, async (req, res) => {
  const { page=1, limit=50, search, region, status } = req.query;
  const offset = (page-1)*limit;
  let where = ['is_active = true'], params = [], pc = 1;
  if (search) { where.push('(business_name ILIKE $' + pc + ' OR account_id ILIKE $' + pc + ')'); params.push('%'+search+'%'); pc++; }
  if (region) { where.push('region = $' + pc); params.push(region); pc++; }
  if (status) { where.push('status = $' + pc); params.push(status); pc++; }
  if (req.user.role === 'region_admin' && req.user.region !== 'all') { where.push('region = $' + pc); params.push(req.user.region); pc++; }
  const w = 'WHERE ' + where.join(' AND ');
  try {
    const count = await pool.query('SELECT COUNT(*) FROM payers ' + w, params);
    const result = await pool.query('SELECT account_id, business_name, category, region, address, phone_number, status, balance_due, last_payment_date, last_payment_channel FROM payers ' + w + ' ORDER BY business_name ASC LIMIT $' + pc + ' OFFSET $' + (pc+1), [...params, limit, offset]);
    res.json({ success: true, payers: result.rows, total: parseInt(count.rows[0].count), page: parseInt(page), pages: Math.ceil(parseInt(count.rows[0].count)/limit) });
  } catch (err) { res.status(500).json({ error: 'Failed to fetch payers' }); }
});

app.get('/api/admin/stats', auth, async (req, res) => {
  try {
    const [tp, comp, pay] = await Promise.all([
      pool.query('SELECT COUNT(*) as total, COALESCE(SUM(balance_due),0) as outstanding FROM payers WHERE is_active=true'),
      pool.query('SELECT status, COUNT(*) as count FROM payers WHERE is_active=true GROUP BY status'),
      pool.query('SELECT COALESCE(SUM(amount_paid),0) as total, COUNT(*) as count FROM payments WHERE status=' + "'success'" + ' AND DATE_TRUNC(' + "'month'" + ',paid_at)=DATE_TRUNC(' + "'month'" + ',NOW())')
    ]);
    const sm = {}; comp.rows.forEach(r => sm[r.status]=parseInt(r.count));
    const total = parseInt(tp.rows[0].total)||0;
    const compliant = sm['Compliant']||0;
    res.json({ success:true, total_payers:total, compliant, overdue:sm['Overdue']||0, pending:sm['Pending']||0, compliance_rate:total>0?Math.round(compliant/total*100):0, monthly_collections:parseFloat(pay.rows[0].total)||0, monthly_transactions:parseInt(pay.rows[0].count)||0, total_outstanding:parseFloat(tp.rows[0].outstanding)||0 });
  } catch (err) { res.status(500).json({ error: 'Failed to fetch stats' }); }
});

app.get('/api/admin/compliance/regions', auth, async (req, res) => {
  try {
    const result = await pool.query('SELECT region, COUNT(*) as total, SUM(CASE WHEN status=' + "'Compliant'" + ' THEN 1 ELSE 0 END) as compliant, SUM(CASE WHEN status=' + "'Overdue'" + ' THEN 1 ELSE 0 END) as overdue, COALESCE(SUM(balance_due),0) as outstanding FROM payers WHERE is_active=true GROUP BY region ORDER BY region');
    res.json({ success: true, regions: result.rows });
  } catch (err) { res.status(500).json({ error: 'Failed to fetch regions' }); }
});

app.get('/api/admin/payments', auth, async (req, res) => {
  const { page=1, limit=50 } = req.query;
  try {
    const result = await pool.query('SELECT p.payment_ref, p.account_id, p.amount_paid, p.lga_amount, p.consulting_fee, p.payment_channel, p.status, p.paid_at, py.business_name, py.region FROM payments p LEFT JOIN payers py ON py.account_id=p.account_id ORDER BY p.created_at DESC LIMIT $1 OFFSET $2', [limit, (page-1)*limit]);
    const count = await pool.query('SELECT COUNT(*) FROM payments');
    res.json({ success:true, payments:result.rows, total:parseInt(count.rows[0].count) });
  } catch (err) { res.status(500).json({ error: 'Failed to fetch payments' }); }
});

app.post('/api/admin/payers/:accountId/remind', auth, async (req, res) => {
  const { accountId } = req.params;
  try {
    const result = await pool.query('SELECT * FROM payers WHERE account_id = $1', [accountId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Payer not found' });
    const payer = result.rows[0];
    const tw = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    await tw.messages.create({ body: 'Onigbongbo LCDA\n\nDear ' + payer.business_name + ', you have an outstanding balance of N' + parseFloat(payer.balance_due).toLocaleString() + '.\n\nPay now: https://onigbongbo-pay.pages.dev\nAccount ID: ' + payer.account_id, from: process.env.TWILIO_PHONE_NUMBER, to: payer.phone_number });
    res.json({ success: true, message: 'Reminder sent' });
  } catch (err) { res.status(500).json({ error: 'Failed to send reminder' }); }
});

const startServer = async () => {
  try {
    await createTables();
    app.listen(PORT, () => console.log('Onigbongbo LCDA API running on port ' + PORT));
  } catch (err) { console.error('Failed to start:', err); process.exit(1); }
};

startServer();
