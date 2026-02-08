# E-Commerce Backend API

A Node.js + Express backend server with SQLite database implementing user authentication, item management, cart operations, and order placement.

## Features

✅ User registration and login with JWT authentication  
✅ Single-device session enforcement (one active token per user)  
✅ SQLite database for persistence  
✅ Password hashing with bcryptjs  
✅ Protected routes with JWT middleware  
✅ CORS enabled for frontend communication  

## Tech Stack

- **Node.js & Express**: Web framework
- **SQLite (better-sqlite3)**: Database
- **JWT (jsonwebtoken)**: Token-based authentication
- **bcryptjs**: Password hashing
- **CORS**: Cross-origin resource sharing

## Setup & Installation

### Prerequisites
- Node.js (v16+)
- npm

### Install Dependencies

```bash
cd backend
npm install
```

### Run the Server

Development mode with auto-reload:
```bash
npm run dev
```

Production mode:
```bash
npm start
```

The server will start on `http://localhost:4000` by default.

## Database Schema

### Users Table
```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  token TEXT,                         -- Stores active JWT token
  cartid INTEGER,                     -- Foreign key to carts(id)
  created_at TEXT DEFAULT (datetime('now'))
);
```

### Items Table
```sql
CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
```

### Carts Table
```sql
CREATE TABLE carts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT,
  status TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(user_id) REFERENCES users(id)
);
```

### Cart Items Table
```sql
CREATE TABLE cart_items (
  cart_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  FOREIGN KEY(cart_id) REFERENCES carts(id),
  FOREIGN KEY(item_id) REFERENCES items(id)
);
```

### Orders Table
```sql
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cart_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(cart_id) REFERENCES carts(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);
```

## API Endpoints

### User Management

#### Create User
```
POST /users
Content-Type: application/json

{
  "username": "alice",
  "password": "password123"
}
```

**Response (201)**:
```json
{
  "user": {
    "id": 1,
    "username": "alice"
  }
}
```

#### List All Users
```
GET /users
```

**Response (200)**:
```json
[
  {
    "id": 1,
    "username": "alice",
    "created_at": "2025-01-20T10:00:00.000Z"
  }
]
```

#### Login (Single-Device Enforced)
```
POST /users/login
Content-Type: application/json

{
  "username": "alice",
  "password": "password123"
}
```

**Response (200)**:
```json
{
  "user": {
    "id": 1,
    "username": "alice"
  },
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Error (403) - Already logged in on another device**:
```json
{
  "error": "You cannot login on another device."
}
```

**Error (400) - Invalid credentials**:
```json
{
  "error": "invalid credentials"
}
```

#### Logout (Protected)
```
POST /users/logout
Authorization: Bearer <TOKEN>
```

**Response (200)**:
```json
{
  "success": true
}
```

### Items

#### Create Item
```
POST /items
Content-Type: application/json

{
  "name": "T-shirt",
  "status": "active"
}
```

**Response (201)**:
```json
{
  "id": 1,
  "name": "T-shirt",
  "status": "active",
  "created_at": "2025-01-20T10:00:00.000Z"
}
```

#### List All Items
```
GET /items
```

**Response (200)**:
```json
[
  {
    "id": 1,
    "name": "T-shirt",
    "status": "active",
    "created_at": "2025-01-20T10:00:00.000Z"
  },
  {
    "id": 2,
    "name": "Mug",
    "status": "active",
    "created_at": "2025-01-20T10:05:00.000Z"
  }
]
```

### Cart (Protected - Requires JWT Token)

#### Add Item to Cart
```
POST /carts
Authorization: Bearer <TOKEN>
Content-Type: application/json

{
  "item_id": 1
}
```

**Response (200)**:
```json
{
  "success": true,
  "cart_id": 1
}
```

#### Get User's Cart
```
GET /carts/me
Authorization: Bearer <TOKEN>
```

**Response (200)**:
```json
{
  "cart_id": 1,
  "name": "shopping",
  "status": "active",
  "created_at": "2025-01-20T10:00:00.000Z",
  "items": [
    {
      "id": 1,
      "name": "T-shirt",
      "status": "active",
      "created_at": "2025-01-20T10:00:00.000Z"
    }
  ]
}
```

#### List All Carts (Public)
```
GET /carts
```

**Response (200)**:
```json
[
  {
    "cart_id": 1,
    "user_id": 1,
    "name": "shopping",
    "status": "active",
    "created_at": "2025-01-20T10:00:00.000Z",
    "items": [
      {
        "id": 1,
        "name": "T-shirt",
        "status": "active"
      }
    ]
  }
]
```

### Orders (Protected - Requires JWT Token)

#### Place Order
```
POST /orders
Authorization: Bearer <TOKEN>
Content-Type: application/json

{
  "cart_id": 1
}
```

**Response (200)**:
```json
{
  "success": true,
  "order_id": 1
}
```

#### Get User's Orders
```
GET /orders/me
Authorization: Bearer <TOKEN>
```

**Response (200)**:
```json
[
  {
    "id": 1,
    "cart_id": 1,
    "created_at": "2025-01-20T10:05:00.000Z",
    "items": [
      {
        "id": 1,
        "name": "T-shirt",
        "status": "active"
      }
    ]
  }
]
```

#### List All Orders (Public)
```
GET /orders
```

**Response (200)**:
```json
[
  {
    "id": 1,
    "cart_id": 1,
    "user_id": 1,
    "created_at": "2025-01-20T10:05:00.000Z",
    "items": [
      {
        "id": 1,
        "name": "T-shirt",
        "status": "active"
      }
    ]
  }
]
```

## Single-Device Session Management

The application enforces single-device login using the following mechanism:

### 1. Token Storage
When a user logs in, the JWT token is stored in the user's record in the database.

### 2. Login Prevention
During login:
- If a valid token already exists in the user's record, login is denied with a **403 Forbidden** error.
- If the stored token is expired, it is cleared and a new login is allowed.

```javascript
if (user.token) {
  try {
    jwt.verify(user.token, JWT_SECRET);
    return res.status(403).json({ error: 'You cannot login on another device.' });
  } catch (err) {
    // token expired — clear it and allow login
    db.prepare('UPDATE users SET token = NULL WHERE id = ?').run(user.id);
  }
}
```

### 3. Token Cleanup
On logout, the token is removed from the database, allowing the user to log in again:

```javascript
db.prepare('UPDATE users SET token = NULL WHERE id = ?').run(req.user.id);
```

## Authentication Middleware

Protected routes use JWT verification:

```javascript
function authenticate(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).json({ error: 'Missing Authorization header' });
  
  const token = auth.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, username, token FROM users WHERE id = ?').get(payload.id);
    if (!user || user.token !== token) {
      return res.status(401).json({ error: 'Token invalid or user logged in elsewhere' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}
```

## Example Usage Flow (curl)

### 1. Create a User
```bash
curl -X POST http://localhost:4000/users \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"pass123"}'
```

### 2. Login
```bash
curl -X POST http://localhost:4000/users/login \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"pass123"}'
```

### 3. Add Item to Cart (use token from login)
```bash
curl -X POST http://localhost:4000/carts \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"item_id":1}'
```

### 4. Place Order
```bash
curl -X POST http://localhost:4000/orders \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"cart_id":1}'
```

### 5. Logout
```bash
curl -X POST http://localhost:4000/users/logout \
  -H "Authorization: Bearer <TOKEN>"
```

## Environment Variables

Create a `.env` file:

```
PORT=4000
JWT_SECRET=your_secret_key_here
```

## Database File

The SQLite database is automatically created as `database.db` in the backend directory.

## Troubleshooting

**User is locked out (can't login from any device)**
- The user's token may be in an inconsistent state. You can manually reset it by clearing the `token` field for that user in the database.

**CORS errors in frontend**
- Ensure backend is running on `http://localhost:4000`
- Frontend should be configured to access this URL

**Token validation errors**
- Ensure the correct JWT token is provided in the `Authorization: Bearer <TOKEN>` header
- Token expires after 7 days (per JWT config)

## License

ISC
