const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const {open} = require('sqlite');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const db = new sqlite3.Database(path.join(__dirname, 'database.db'));
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

// Promisify database operations
const dbRun = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

const dbGet = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const dbAll = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
};

// Initialize schema
async function initDb() {
  try {
    const schemas = [
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        token TEXT,
        cartid INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY(cartid) REFERENCES carts(id)
      )`,
      `CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS carts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT,
        status TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY(user_id) REFERENCES users(id)
      )`,
      `CREATE TABLE IF NOT EXISTS cart_items (
        cart_id INTEGER NOT NULL,
        item_id INTEGER NOT NULL,
        FOREIGN KEY(cart_id) REFERENCES carts(id),
        FOREIGN KEY(item_id) REFERENCES items(id)
      )`,
      `CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cart_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY(cart_id) REFERENCES carts(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
      )`
    ];

    for (const schema of schemas) {
      await dbRun(schema);
    }

    // Ensure token column exists
    try {
      const cols = await dbAll("PRAGMA table_info(users)");
      const hasToken = cols.some(c => c.name === 'token');
      if (!hasToken) {
        await dbRun('ALTER TABLE users ADD COLUMN token TEXT');
      }
    } catch (err) {
      // Column already exists
    }

    // Seed items
    const pCount = await dbGet('SELECT COUNT(*) as c FROM items');
    if (pCount.c === 0) {
      await dbRun('INSERT INTO items (name, status) VALUES (?, ?)', ['T-shirt', 'active']);
      await dbRun('INSERT INTO items (name, status) VALUES (?, ?)', ['Mug', 'active']);
      await dbRun('INSERT INTO items (name, status) VALUES (?, ?)', ['Sticker Pack', 'active']);
    }

    console.log('Database initialized');
  } catch (err) {
    console.error('Database initialization error:', err);
  }
}

function generateToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
}

function authenticate(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).json({ error: 'Missing Authorization header' });
  const parts = auth.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') return res.status(401).json({ error: 'Invalid Authorization format' });
  const token = parts[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    // Store payload for async use
    req.user = payload;
    req.token = token;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// Routes
// Create user
app.post('/users', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'username and password required' });
    const hash = bcrypt.hashSync(password, 10);
    
    await dbRun('INSERT INTO users (username, password) VALUES (?, ?)', [username, hash]);
    const user = await dbGet('SELECT id, username FROM users WHERE username = ?', [username]);
    return res.status(201).json({ user });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(400).json({ error: 'username already exists' });
    }
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

// List users (no sensitive fields)
app.get('/users', async (req, res) => {
  try {
    const users = await dbAll('SELECT id, username, created_at FROM users');
    res.json(users);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Login with single-device enforcement
app.post('/users/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'username and password required' });
    
    const user = await dbGet('SELECT id, username, password, token FROM users WHERE username = ?', [username]);
    if (!user) return res.status(400).json({ error: 'invalid credentials' });
    
    const ok = bcrypt.compareSync(password, user.password);
    if (!ok) return res.status(400).json({ error: 'invalid credentials' });

    if (user.token) {
      try {
        // if stored token is still valid, prevent login from another device
        jwt.verify(user.token, JWT_SECRET);
        return res.status(403).json({ error: 'You cannot login on another device.' });
      } catch (err) {
        // token expired or invalid — clear it and allow login
        await dbRun('UPDATE users SET token = NULL WHERE id = ?', [user.id]);
      }
    }

    const token = generateToken(user);
    await dbRun('UPDATE users SET token = ? WHERE id = ?', [token, user.id]);
    return res.json({ user: { id: user.id, username: user.username }, token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

// Logout (clears stored token)
app.post('/users/logout', async (req, res) => {
  try {
    await authenticate(req, res, async () => {
      const user = await dbGet('SELECT id FROM users WHERE id = ?', [req.user.id]);
      if (!user) return res.status(401).json({ error: 'User not found' });
      
      // Single-device enforcement check
      const storedUser = await dbGet('SELECT token FROM users WHERE id = ?', [req.user.id]);
      if (!storedUser || !storedUser.token || storedUser.token !== req.token) {
        return res.status(401).json({ error: 'Token invalid or user logged in elsewhere' });
      }
      
      await dbRun('UPDATE users SET token = NULL WHERE id = ?', [req.user.id]);
      return res.json({ success: true });
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

// Items endpoints
app.post('/items', async (req, res) => {
  try {
    const { name, status } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    
    await dbRun('INSERT INTO items (name, status) VALUES (?, ?)', [name, status || 'active']);
    const item = await dbGet('SELECT id, name, status, created_at FROM items WHERE name = ?', [name]);
    res.status(201).json(item);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

app.get('/items', async (req, res) => {
  try {
    const products = await dbAll('SELECT id, name, status, created_at FROM items');
    res.json(products);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Cart endpoints - user must be authenticated
app.post('/carts', async (req, res) => {
  try {
    await authenticate(req, res, async () => {
      const { item_id } = req.body;
      if (!item_id) return res.status(400).json({ error: 'item_id required' });
      
      // Single-device check
      const storedUser = await dbGet('SELECT token FROM users WHERE id = ?', [req.user.id]);
      if (!storedUser || !storedUser.token || storedUser.token !== req.token) {
        return res.status(401).json({ error: 'Token invalid' });
      }
      
      const item = await dbGet('SELECT id FROM items WHERE id = ?', [item_id]);
      if (!item) return res.status(400).json({ error: 'item not found' });

      let cart = await dbGet('SELECT id FROM carts WHERE user_id = ?', [req.user.id]);
      if (!cart) {
        await dbRun('INSERT INTO carts (user_id) VALUES (?)', [req.user.id]);
        cart = await dbGet('SELECT id FROM carts WHERE user_id = ?', [req.user.id]);
      }

      const existing = await dbGet('SELECT cart_id, item_id FROM cart_items WHERE cart_id = ? AND item_id = ?', [cart.id, item_id]);
      if (!existing) {
        await dbRun('INSERT INTO cart_items (cart_id, item_id) VALUES (?, ?)', [cart.id, item_id]);
      }
      return res.json({ success: true, cart_id: cart.id });
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// List all carts (public)
app.get('/carts', async (req, res) => {
  try {
    const carts = await dbAll('SELECT id, user_id, name, status, created_at FROM carts');
    const result = [];
    for (const c of carts) {
      const items = await dbAll(
        `SELECT p.id, p.name, p.status FROM cart_items ci 
         JOIN items p ON p.id = ci.item_id WHERE ci.cart_id = ?`,
        [c.id]
      );
      result.push({ cart_id: c.id, user_id: c.user_id, name: c.name, status: c.status, created_at: c.created_at, items });
    }
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Get current user's cart
app.get('/carts/me', async (req, res) => {
  try {
    await authenticate(req, res, async () => {
      // Single-device check
      const storedUser = await dbGet('SELECT token FROM users WHERE id = ?', [req.user.id]);
      if (!storedUser || !storedUser.token || storedUser.token !== req.token) {
        return res.status(401).json({ error: 'Token invalid' });
      }
      
      const cart = await dbGet('SELECT id, name, status, created_at FROM carts WHERE user_id = ?', [req.user.id]);
      if (!cart) return res.json({ items: [] });
      
      const items = await dbAll(
        `SELECT p.id, p.name, p.status, p.created_at
         FROM cart_items ci
         JOIN items p ON p.id = ci.item_id
         WHERE ci.cart_id = ?`,
        [cart.id]
      );
      res.json({ cart_id: cart.id, name: cart.name, status: cart.status, created_at: cart.created_at, items });
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Orders
// Create order from cart
app.post('/orders', async (req, res) => {
  try {
    await authenticate(req, res, async () => {
      const { cart_id } = req.body;
      if (!cart_id) return res.status(400).json({ error: 'cart_id required' });
      
      // Single-device check
      const storedUser = await dbGet('SELECT token FROM users WHERE id = ?', [req.user.id]);
      if (!storedUser || !storedUser.token || storedUser.token !== req.token) {
        return res.status(401).json({ error: 'Token invalid' });
      }
      
      const cart = await dbGet('SELECT id, user_id FROM carts WHERE id = ?', [cart_id]);
      if (!cart) return res.status(400).json({ error: 'cart not found' });
      if (cart.user_id !== req.user.id) return res.status(403).json({ error: 'cart does not belong to user' });

      const items = await dbAll(
        `SELECT p.id, p.name, p.status
         FROM cart_items ci
         JOIN items p ON p.id = ci.item_id
         WHERE ci.cart_id = ?`,
        [cart.id]
      );
      if (!items || items.length === 0) return res.status(400).json({ error: 'cart is empty' });

      await dbRun(
        'INSERT INTO orders (cart_id, user_id) VALUES (?, ?)',
        [cart_id, req.user.id]
      );
      
      const order = await dbGet('SELECT id FROM orders WHERE user_id = ? AND cart_id = ? ORDER BY created_at DESC LIMIT 1', [req.user.id, cart_id]);
      const orderId = order.id;

      // Clear cart items
      await dbRun('DELETE FROM cart_items WHERE cart_id = ?', [cart_id]);
      
      return res.json({ success: true, order_id: orderId });
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// List all orders (public)
app.get('/orders', async (req, res) => {
  try {
    const orders = await dbAll('SELECT id, cart_id, user_id, created_at FROM orders ORDER BY created_at DESC');
    const result = [];
    for (const o of orders) {
      const items = await dbAll(
        `SELECT p.id, p.name, p.status FROM cart_items ci
         JOIN items p ON p.id = ci.item_id
         WHERE ci.cart_id = ?`,
        [o.cart_id]
      );
      result.push({ id: o.id, cart_id: o.cart_id, user_id: o.user_id, created_at: o.created_at, items });
    }
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// List orders for current user
app.get('/orders/me', async (req, res) => {
  try {
    await authenticate(req, res, async () => {
      // Single-device check
      const storedUser = await dbGet('SELECT token FROM users WHERE id = ?', [req.user.id]);
      if (!storedUser || !storedUser.token || storedUser.token !== req.token) {
        return res.status(401).json({ error: 'Token invalid' });
      }
      
      const orders = await dbAll('SELECT id, cart_id, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
      const result = [];
      for (const o of orders) {
        const items = await dbAll(
          `SELECT p.id, p.name, p.status FROM cart_items ci
           JOIN items p ON p.id = ci.item_id
           WHERE ci.cart_id = ?`,
          [o.cart_id]
        );
        result.push({ id: o.id, cart_id: o.cart_id, created_at: o.created_at, items });
      }
      res.json(result);
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  }
});

// Initialize database and start server
initDb().then(() => {
  const PORT = process.env.PORT || 4000;
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});

