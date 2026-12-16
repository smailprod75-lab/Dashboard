PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'admin',
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'Autres',
 duration TEXT NOT NULL DEFAULT '1 mois',
 price INTEGER NOT NULL DEFAULT 0,
 purchase_price INTEGER NOT NULL DEFAULT 0,
 description TEXT DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS access_codes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 product_id INTEGER NOT NULL,
 code TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'available',
 order_id INTEGER,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 FOREIGN KEY(product_id) REFERENCES products(id),
 UNIQUE(product_id, code)
);
CREATE TABLE IF NOT EXISTS customers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT DEFAULT '',
 phone TEXT DEFAULT '',
 notes TEXT DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 customer_id INTEGER NOT NULL,
 product_id INTEGER NOT NULL,
 code_id INTEGER,
 amount INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',
 payment_method TEXT NOT NULL DEFAULT 'manual',
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 FOREIGN KEY(customer_id) REFERENCES customers(id),
 FOREIGN KEY(product_id) REFERENCES products(id),
 FOREIGN KEY(code_id) REFERENCES access_codes(id)
);
CREATE INDEX IF NOT EXISTS idx_codes_product_status ON access_codes(product_id,status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
