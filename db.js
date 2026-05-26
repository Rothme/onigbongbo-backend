const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

const createTables = async () => {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        full_name VARCHAR(200),
        role VARCHAR(50) DEFAULT 'region_admin',
        region VARCHAR(100),
        is_active BOOLEAN
cat > ~/onigbongbo-backend/db.js << 'EOF'
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

const createTables = async () => {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        full_name VARCHAR(200),
        role VARCHAR(50) DEFAULT 'region_admin',
        region VARCHAR(100),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW(),
        last_login TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS payers (
        id SERIAL PRIMARY KEY,
        account_id VARCHAR(50) UNIQUE NOT NULL,
        business_name VARCHAR(255) NOT NULL,
        category VARCHAR(100),
        region VARCHAR(100),
        address TEXT,
        phone_number VARCHAR(20),
        email VARCHAR(255),
        status VARCHAR(20) DEFAULT 'Pending',
        balance_due NUMERIC(12,2) DEFAULT 0,
        last_payment_date VARCHAR(50),
        last_payment_channel VARCHAR(50),
        lga_id VARCHAR(50) DEFAULT 'onigbongbo',
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS invoices (
        id SERIAL PRIMARY KEY,
        invoice_ref VARCHAR(50) UNIQUE NOT NULL,
        account_id VARCHAR(50) REFERENCES payers(account_id),
        payer_id INTEGER REFERENCES payers(id),
        levy_type VARCHAR(100),
        description TEXT,
        amount NUMERIC(12,2) NOT NULL,
        due_date DATE,
        status VARCHAR(20) DEFAULT 'pending',
        lga_id VARCHAR(50) DEFAULT 'onigbongbo',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS invoice_items (
        id SERIAL PRIMARY KEY,
        invoice_id INTEGER REFERENCES invoices(id),
        name VARCHAR(200) NOT NULL,
        description TEXT,
        amount NUMERIC(12,2) NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        payment_ref VARCHAR(100) UNIQUE NOT NULL,
        invoice_id INTEGER REFERENCES invoices(id),
        account_id VARCHAR(50),
        payer_name VARCHAR(255),
        amount_paid NUMERIC(12,2) NOT NULL,
        lga_amount NUMERIC(12,2),
        consulting_fee NUMERIC(12,2),
        paystack_reference VARCHAR(100),
        payment_channel VARCHAR(50),
        status VARCHAR(20) DEFAULT 'pending',
        lga_id VARCHAR(50) DEFAULT 'onigbongbo',
        paid_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS otps (
        id SERIAL PRIMARY KEY,
        account_id VARCHAR(50) NOT NULL,
        phone_number VARCHAR(20) NOT NULL,
        otp_code VARCHAR(10) NOT NULL,
        is_used BOOLEAN DEFAULT false,
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS notification_log (
        id SERIAL PRIMARY KEY,
        account_id VARCHAR(50),
        phone_number VARCHAR(20),
        message_type VARCHAR(50),
        channel VARCHAR(20),
        status VARCHAR(20),
        sent_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_payers_account_id ON payers(account_id);
      CREATE INDEX IF NOT EXISTS idx_payers_region ON payers(region);
      CREATE INDEX IF NOT EXISTS idx_payers_status ON payers(status);
      CREATE INDEX IF NOT EXISTS idx_invoices_account_id ON invoices(account_id);
      CREATE INDEX IF NOT EXISTS idx_payments_account_id ON payments(account_id);
      CREATE INDEX IF NOT EXISTS idx_otps_account_id ON otps(account_id);
    `);
    const bcrypt = require('bcryptjs');
    const hash = await bcrypt.hash('lcda2026', 10);
    await client.query(`
      INSERT INTO admin_users (username, password_hash, full_name, role, region)
      VALUES ('admin', $1, 'Super Admin', 'super_admin', 'all')
      ON CONFLICT (username) DO NOTHING
    `, [hash]);
    console.log('Database tables created successfully');
  } catch (err) {
    console.error('Database setup error:', err.message);
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { pool, createTables };
