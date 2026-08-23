import cors from 'cors'
import express from 'express'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import sqlite3 from 'sqlite3'
import { fileURLToPath } from 'node:url'
import { Server } from 'socket.io'

const app = express()
const server = http.createServer(app)
const CLIENT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(process.env.CLIENT_ORIGIN || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
]
const io = new Server(server, {
  cors: {
    origin: process.env.NODE_ENV === 'production' ? true : CLIENT_ORIGINS,
    credentials: true,
  },
})

const PORT = Number(process.env.PORT || 4000)
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me'
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dbPath = process.env.DB_PATH || path.resolve(__dirname, '../db/app.db')

fs.mkdirSync(path.dirname(dbPath), { recursive: true })
console.log(`SQLite: ${dbPath}`)

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Не удалось открыть базу SQLite:', err)
    process.exit(1)
  }
})
const organizations = ['ГИБДД']

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) reject(err)
      else resolve(this)
    })
  })
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err)
      else resolve(row)
    })
  })
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err)
      else resolve(rows)
    })
  })
}

function publicError(err, fallback) {
  if (err?.message) return err.message
  return fallback
}

db.serialize(() => {
  db.run('PRAGMA foreign_keys = ON')
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nickname TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      organization TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nickname ON users(nickname)')
  db.run(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate_number TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL,
      model TEXT NOT NULL,
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS wanted_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      cleared_at DATETIME,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(
    'CREATE INDEX IF NOT EXISTS idx_wanted_alerts_vehicle_status ON wanted_alerts(vehicle_id, status)',
  )
  db.run(`
    CREATE TABLE IF NOT EXISTS ap_protocols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      issued_at TEXT NOT NULL,
      offender_name TEXT NOT NULL,
      plate_number TEXT,
      article TEXT NOT NULL,
      location TEXT,
      notes TEXT,
      details TEXT,
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS ap_resolutions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      protocol_id INTEGER,
      issued_at TEXT NOT NULL,
      offender_name TEXT NOT NULL,
      plate_number TEXT,
      article TEXT NOT NULL,
      amount REAL,
      decision TEXT NOT NULL,
      notes TEXT,
      details TEXT,
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (protocol_id) REFERENCES ap_protocols(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run('ALTER TABLE ap_resolutions ADD COLUMN details TEXT', () => {})
  db.run('ALTER TABLE ap_protocols ADD COLUMN details TEXT', () => {})
  db.run(`UPDATE users SET organization = 'ГИБДД' WHERE organization != 'ГИБДД'`)
  db.run(`
    CREATE TABLE IF NOT EXISTS duty_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run('ALTER TABLE wanted_alerts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0', () => {})
  db.run('ALTER TABLE ap_resolutions ADD COLUMN paid INTEGER NOT NULL DEFAULT 0', () => {})
  db.run('ALTER TABLE duty_log ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0', () => {})
  db.run(`
    CREATE TABLE IF NOT EXISTS patrols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      vehicle TEXT NOT NULL,
      district TEXT NOT NULL,
      crew TEXT NOT NULL,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      ended_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS officer_status (
      user_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS backup_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      plate_number TEXT,
      location TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      resolved_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS vehicle_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate_number TEXT NOT NULL,
      kind TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      cleared_at DATETIME,
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS officer_profiles (
      user_id INTEGER PRIMARY KEY,
      callsign TEXT,
      rank TEXT,
      badge TEXT,
      phone TEXT,
      radio TEXT,
      unit TEXT,
      position TEXT,
      notes TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS officer_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      due_at TEXT,
      done INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS drafts (
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, kind),
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `)
  db.run("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'inspector'", () => {})
  db.run("ALTER TABLE users ADD COLUMN official_name TEXT NOT NULL DEFAULT ''", () => {})
  db.run("ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT ''", () => {})
  db.run("ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT ''", () => {})
  db.run("ALTER TABLE users ADD COLUMN patronymic TEXT NOT NULL DEFAULT ''", () => {})
  db.run(`
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      issued_at TEXT NOT NULL,
      addressee TEXT,
      subject TEXT,
      body TEXT NOT NULL,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS news (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      photo TEXT,
      created_by INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    )
  `)
  db.run(`
    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      radio_mode INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  db.run('ALTER TABLE messages ADD COLUMN channel_id INTEGER', () => {})
  db.run("ALTER TABLE users ADD COLUMN ptt_key TEXT NOT NULL DEFAULT ''", () => {})
  db.run(`
    INSERT INTO channels (kind, name, radio_mode)
    SELECT 'text', 'Канал ДПС', 0
    WHERE NOT EXISTS (SELECT 1 FROM channels WHERE kind = 'text')
  `)
  db.run(`
    INSERT INTO channels (kind, name, radio_mode)
    SELECT 'voice', 'Общий эфир', 0
    WHERE NOT EXISTS (SELECT 1 FROM channels WHERE kind = 'voice')
  `)
  db.run(`
    UPDATE messages
    SET channel_id = (SELECT id FROM channels WHERE kind = 'text' ORDER BY id LIMIT 1)
    WHERE channel_id IS NULL
  `)
  db.run(`
    INSERT INTO reports (number, issued_at, addressee, subject, body, details, status, created_by, created_at)
    SELECT
      'Ж-' || d.id,
      COALESCE(date(d.created_at), date('now')),
      'Начальнику УГИБДД по Нижегородской области',
      'Запись журнала смены',
      d.body,
      '{}',
      'pending',
      d.user_id,
      d.created_at
    FROM duty_log d
    WHERE NOT EXISTS (SELECT 1 FROM reports r WHERE r.number = 'Ж-' || d.id)
  `)
  db.get("SELECT id FROM users WHERE role = 'chief' LIMIT 1", (_err, row) => {
    if (!row) {
      db.run("UPDATE users SET role = 'chief' WHERE id = (SELECT MIN(id) FROM users)")
    }
  })
})

app.use(
  cors({
    origin: process.env.NODE_ENV === 'production' ? true : CLIENT_ORIGINS,
  }),
)
app.use(express.json({ limit: '8mb' }))

const STAFF_ROLES = ['inspector', 'admin', 'chief']
const ALL_ROLES = ['user', 'inspector', 'admin', 'chief']
const OFFICER_NAME_SQL = `COALESCE(NULLIF(TRIM(u.official_name), ''), u.nickname)`

function publicUser(row) {
  return {
    id: row.id,
    nickname: row.nickname,
    organization: row.organization || 'ГИБДД',
    role: row.role || 'user',
    officialName: row.official_name || '',
    lastName: row.last_name || '',
    firstName: row.first_name || '',
    patronymic: row.patronymic || '',
    pttKey: row.ptt_key || '',
  }
}

function composeOfficialName(lastName, firstName, patronymic) {
  return [lastName, firstName, patronymic]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ')
}

function officerLabel(user) {
  return String(user?.officialName || user?.nickname || '').trim()
}

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      nickname: user.nickname,
      organization: user.organization,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: '7d' },
  )
}

function requireStaff(req, res, next) {
  if (!STAFF_ROLES.includes(req.user?.role)) {
    return res.status(403).json({ error: 'Действие доступно только личному составу ГИБДД' })
  }
  return next()
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ error: 'Недостаточно прав' })
    }
    return next()
  }
}

function requireGibdd(req, res, next) {
  return requireStaff(req, res, next)
}

function normalizePlate(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
}

async function nextDocNumber(tableSql, prefix) {
  const year = new Date().getFullYear()
  const rows = await dbAll(tableSql, [`${prefix}-${year}-%`])
  let max = 0
  for (const row of rows) {
    const match = String(row.number ?? '').match(/-(\d+)$/)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}-${year}-${String(max + 1).padStart(4, '0')}`
}

const REPORT_LIST_SQL = `
  SELECT
    r.id,
    r.number,
    r.issued_at AS issuedAt,
    r.addressee,
    r.subject,
    r.body,
    r.details,
    r.status,
    r.created_at AS createdAt,
    ${OFFICER_NAME_SQL} AS createdBy
  FROM reports r
  JOIN users u ON u.id = r.created_by
`

function expandReport(row) {
  const expanded = expandDetails(row)
  if (!expanded) return expanded
  return expanded
}

async function insertReport({ userId, number, issuedAt, addressee, subject, body, details, status }) {
  const result = await dbRun(
    `
      INSERT INTO reports (number, issued_at, addressee, subject, body, details, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      number,
      issuedAt,
      addressee || null,
      subject || null,
      body,
      JSON.stringify(details || {}),
      status || 'pending',
      userId,
    ],
  )
  const row = await dbGet(`${REPORT_LIST_SQL} WHERE r.id = ?`, [result.lastID])
  return expandReport(row)
}

const VEHICLE_LIST_SQL = `
  SELECT
    v.id,
    v.plate_number AS plateNumber,
    v.color,
    v.model,
    v.created_at AS createdAt,
    CASE WHEN w.id IS NULL THEN 0 ELSE 1 END AS isWanted,
    w.id AS wantedId,
    w.reason AS wantedReason,
    w.created_at AS wantedAt,
    COALESCE(w.pinned, 0) AS wantedPinned
  FROM vehicles v
  LEFT JOIN wanted_alerts w ON w.vehicle_id = v.id AND w.status = 'active'
`

function authMiddleware(req, res, next) {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Нет токена авторизации' })
  }

  const token = header.slice(7)
  let decoded
  try {
    decoded = jwt.verify(token, JWT_SECRET)
  } catch {
    return res.status(401).json({ error: 'Токен недействителен' })
  }

  dbGet(
    `
      SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic, ptt_key
      FROM users
      WHERE id = ?
    `,
    [decoded.id],
  )
    .then((row) => {
      if (!row) {
        return res.status(401).json({ error: 'Пользователь не найден' })
      }
      req.user = publicUser(row)
      return next()
    })
    .catch(() => res.status(401).json({ error: 'Токен недействителен' }))
}

app.get('/api/organizations', (_req, res) => {
  res.json(organizations)
})

app.post('/api/auth/register', async (req, res) => {
  const nickname = String(req.body?.nickname ?? '').trim()
  const password = String(req.body?.password ?? '')
  const organization = 'ГИБДД'

  if (!nickname || !password || !organization) {
    return res.status(400).json({ error: 'Заполните все поля' })
  }
  if (nickname.length < 2 || nickname.length > 32) {
    return res.status(400).json({ error: 'Ник должен быть от 2 до 32 символов' })
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Пароль слишком короткий' })
  }
  if (!organizations.includes(organization)) {
    return res.status(400).json({ error: 'Неверная организация' })
  }

  try {
    const exists = await dbGet('SELECT id FROM users WHERE nickname = ?', [nickname])
    if (exists) {
      return res.status(409).json({ error: 'Ник уже занят' })
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const technicalEmail = `${nickname}_${Date.now()}@local.portal`
    const existingChief = await dbGet("SELECT id FROM users WHERE role = 'chief' LIMIT 1")
    const role = existingChief ? 'user' : 'chief'
    const result = await dbRun(
      `
        INSERT INTO users (nickname, email, password_hash, organization, role)
        VALUES (?, ?, ?, ?, ?)
      `,
      [nickname, technicalEmail, passwordHash, organization, role],
    )

    const row = await dbGet(
      `
        SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic
        FROM users WHERE id = ?
      `,
      [result.lastID],
    )
    const user = publicUser(row)
    return res.status(201).json({ token: signToken(user), user })
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Ник уже занят' })
    }
    return res.status(500).json({ error: publicError(err, 'Ошибка при регистрации') })
  }
})

app.post('/api/auth/login', async (req, res) => {
  const nickname = String(req.body?.nickname ?? '').trim()
  const password = String(req.body?.password ?? '')
  if (!nickname || !password) {
    return res.status(400).json({ error: 'Введите ник и пароль' })
  }

  try {
    const user = await dbGet(
      `
        SELECT id, nickname, password_hash, organization, role, official_name, last_name, first_name, patronymic, ptt_key
        FROM users
        WHERE nickname = ?
      `,
      [nickname],
    )
    if (!user) {
      return res.status(401).json({ error: 'Неверный ник или пароль' })
    }

    const ok = await bcrypt.compare(password, user.password_hash)
    if (!ok) {
      return res.status(401).json({ error: 'Неверный ник или пароль' })
    }

    const publicProfile = publicUser(user)
    return res.json({ token: signToken(publicProfile), user: publicProfile })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Ошибка базы данных') })
  }
})

app.get('/api/auth/me', authMiddleware, async (req, res) => {
  return res.json(req.user)
})

const DEFAULT_PROFILE = {
  callsign: '',
  rank: 'инспектор ДПС',
  badge: '',
  phone: '',
  radio: '',
  unit: 'УГИБДД по Нижегородской области',
  position: 'строевой инспектор ДПС',
  notes: '',
}

async function readProfile(userId) {
  const row = await dbGet(
    `
      SELECT callsign, rank, badge, phone, radio, unit, position, notes
      FROM officer_profiles
      WHERE user_id = ?
    `,
    [userId],
  )
  return { ...DEFAULT_PROFILE, ...(row || {}) }
}

function parseProfileBody(body) {
  return {
    callsign: String(body?.callsign ?? '').trim().slice(0, 32),
    rank: String(body?.rank ?? DEFAULT_PROFILE.rank).trim().slice(0, 64) || DEFAULT_PROFILE.rank,
    badge: String(body?.badge ?? '').trim().slice(0, 32),
    phone: String(body?.phone ?? '').trim().slice(0, 32),
    radio: String(body?.radio ?? '').trim().slice(0, 32),
    unit: String(body?.unit ?? DEFAULT_PROFILE.unit).trim().slice(0, 120) || DEFAULT_PROFILE.unit,
    position: String(body?.position ?? DEFAULT_PROFILE.position).trim().slice(0, 80) || DEFAULT_PROFILE.position,
    notes: String(body?.notes ?? '').trim().slice(0, 2000),
  }
}

async function upsertProfile(userId, profile) {
  await dbRun(
    `
      INSERT INTO officer_profiles (
        user_id, callsign, rank, badge, phone, radio, unit, position, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        callsign = excluded.callsign,
        rank = excluded.rank,
        badge = excluded.badge,
        phone = excluded.phone,
        radio = excluded.radio,
        unit = excluded.unit,
        position = excluded.position,
        notes = excluded.notes,
        updated_at = CURRENT_TIMESTAMP
    `,
    [
      userId,
      profile.callsign,
      profile.rank,
      profile.badge,
      profile.phone,
      profile.radio,
      profile.unit,
      profile.position,
      profile.notes,
    ],
  )
  return profile
}

app.get('/api/gibdd/cabinet', authMiddleware, requireGibdd, async (req, res) => {
  try {
    const profile = await readProfile(req.user.id)
    const [
      protocols,
      resolutions,
      wanted,
      patrols,
      dutyNotes,
      unpaid,
      myProtocols,
      myResolutions,
      myPatrols,
      reminders,
      colleagues,
    ] = await Promise.all([
      dbGet('SELECT COUNT(*) AS n FROM ap_protocols WHERE created_by = ?', [req.user.id]),
      dbGet('SELECT COUNT(*) AS n FROM ap_resolutions WHERE created_by = ?', [req.user.id]),
      dbGet('SELECT COUNT(*) AS n FROM wanted_alerts WHERE created_by = ?', [req.user.id]),
      dbGet('SELECT COUNT(*) AS n FROM patrols WHERE user_id = ?', [req.user.id]),
      dbGet('SELECT COUNT(*) AS n FROM duty_log WHERE user_id = ?', [req.user.id]),
      dbGet(
        `
          SELECT COUNT(*) AS n FROM ap_resolutions
          WHERE created_by = ? AND decision = 'штраф' AND COALESCE(paid, 0) = 0
            AND date(issued_at, '+60 days') <= date('now')
        `,
        [req.user.id],
      ),
      dbAll(`${PROTOCOL_LIST_SQL} WHERE p.created_by = ? ORDER BY p.id DESC LIMIT 8`, [req.user.id]),
      dbAll(`${RESOLUTION_LIST_SQL} WHERE r.created_by = ? ORDER BY r.id DESC LIMIT 8`, [req.user.id]),
      dbAll(
        `
          SELECT id, vehicle, district, crew, started_at AS startedAt, ended_at AS endedAt
          FROM patrols WHERE user_id = ? ORDER BY id DESC LIMIT 8
        `,
        [req.user.id],
      ),
      dbAll(
        `
          SELECT id, body, due_at AS dueAt, done, created_at AS createdAt
          FROM officer_reminders WHERE user_id = ? ORDER BY done ASC, id DESC LIMIT 40
        `,
        [req.user.id],
      ),
      dbAll(
        `
          SELECT u.id, u.nickname, u.role, u.official_name AS officialName,
            u.last_name AS lastName, u.first_name AS firstName, u.patronymic,
            COALESCE(p.rank, 'инспектор ДПС') AS rank,
            COALESCE(p.callsign, '') AS callsign, COALESCE(s.status, '') AS status
          FROM users u
          LEFT JOIN officer_profiles p ON p.user_id = u.id
          LEFT JOIN officer_status s ON s.user_id = u.id
          WHERE u.organization = 'ГИБДД' AND u.role IN ('inspector', 'admin', 'chief')
          ORDER BY u.nickname
        `,
      ),
    ])
    return res.json({
      profile,
      nickname: req.user.nickname,
      officialName: req.user.officialName,
      role: req.user.role,
      stats: {
        protocols: protocols?.n || 0,
        resolutions: resolutions?.n || 0,
        wanted: wanted?.n || 0,
        patrols: patrols?.n || 0,
        dutyNotes: dutyNotes?.n || 0,
        unpaid: unpaid?.n || 0,
      },
      myProtocols: myProtocols.map(expandProtocol),
      myResolutions: myResolutions.map(expandResolution),
      myPatrols,
      reminders: reminders.map((row) => ({ ...row, done: Boolean(row.done) })),
      colleagues,
    })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось открыть кабинет') })
  }
})

app.put('/api/gibdd/cabinet/profile', authMiddleware, requireRoles('admin', 'chief'), async (req, res) => {
  try {
    const profile = await upsertProfile(req.user.id, parseProfileBody(req.body))
    return res.json(profile)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить профиль') })
  }
})

app.get('/api/gibdd/officers', authMiddleware, requireRoles('admin', 'chief'), async (_req, res) => {
  try {
    const rows = await dbAll(
      `
        SELECT u.id, u.nickname, u.role, u.official_name AS officialName,
          u.last_name AS lastName, u.first_name AS firstName, u.patronymic,
          COALESCE(u.ptt_key, '') AS pttKey,
          COALESCE(p.rank, 'инспектор ДПС') AS rank,
          COALESCE(p.callsign, '') AS callsign,
          COALESCE(p.badge, '') AS badge,
          COALESCE(p.phone, '') AS phone,
          COALESCE(p.radio, '') AS radio,
          COALESCE(p.unit, '') AS unit,
          COALESCE(p.position, '') AS position,
          COALESCE(p.notes, '') AS notes
        FROM users u
        LEFT JOIN officer_profiles p ON p.user_id = u.id
        WHERE u.role IN ('user', 'inspector', 'admin', 'chief')
        ORDER BY u.role, u.nickname
      `,
    )
    return res.json(rows)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось загрузить личный состав') })
  }
})

app.put('/api/gibdd/officers/:id/profile', authMiddleware, requireRoles('admin', 'chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный сотрудник' })
  }
  try {
    const officer = await dbGet('SELECT id FROM users WHERE id = ?', [id])
    if (!officer) return res.status(404).json({ error: 'Сотрудник не найден' })
    const profile = await upsertProfile(id, parseProfileBody(req.body))
    return res.json(profile)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить карточку') })
  }
})

app.put('/api/gibdd/officers/:id/nick', authMiddleware, requireRoles('admin', 'chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный сотрудник' })
  }
  const lastName = String(req.body?.lastName ?? '').trim().slice(0, 64)
  const firstName = String(req.body?.firstName ?? '').trim().slice(0, 64)
  const patronymic = String(req.body?.patronymic ?? '').trim().slice(0, 64)
  const officialName = composeOfficialName(lastName, firstName, patronymic)
  if (!officialName) {
    return res.status(400).json({ error: 'Укажите фамилию, имя и отчество' })
  }
  try {
    const result = await dbRun(
      `
        UPDATE users
        SET last_name = ?, first_name = ?, patronymic = ?, official_name = ?
        WHERE id = ?
      `,
      [lastName, firstName, patronymic, officialName, id],
    )
    if (!result.changes) return res.status(404).json({ error: 'Сотрудник не найден' })
    const row = await dbGet(
      `
        SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic
        FROM users WHERE id = ?
      `,
      [id],
    )
    return res.json(publicUser(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось назначить ник') })
  }
})

app.put('/api/gibdd/officers/:id/role', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  const role = String(req.body?.role ?? '').trim()
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный сотрудник' })
  }
  if (!ALL_ROLES.includes(role)) {
    return res.status(400).json({ error: 'Некорректная роль' })
  }
  try {
    const target = await dbGet('SELECT id, role FROM users WHERE id = ?', [id])
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден' })
    if (target.role === 'chief' && role !== 'chief') {
      const chiefs = await dbGet("SELECT COUNT(*) AS n FROM users WHERE role = 'chief'")
      if ((chiefs?.n || 0) <= 1) {
        return res.status(400).json({ error: 'Нельзя снять последнего начальника УГИБДД' })
      }
    }
    await dbRun('UPDATE users SET role = ? WHERE id = ?', [role, id])
    const row = await dbGet(
      `
        SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic
        FROM users WHERE id = ?
      `,
      [id],
    )
    return res.json(publicUser(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось изменить роль') })
  }
})

app.put('/api/me/ptt-key', authMiddleware, requireGibdd, async (req, res) => {
  if (!['inspector', 'admin', 'chief'].includes(req.user?.role)) {
    return res.status(403).json({ error: 'Клавишу рации может назначить инспектор, администратор или начальник' })
  }
  const pttKey = String(req.body?.pttKey ?? '').trim().slice(0, 32)
  if (pttKey && !/^[A-Za-z0-9]+$/.test(pttKey)) {
    return res.status(400).json({ error: 'Некорректная клавиша' })
  }
  try {
    await dbRun('UPDATE users SET ptt_key = ? WHERE id = ?', [pttKey, req.user.id])
    const row = await dbGet(
      `
        SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic, ptt_key
        FROM users WHERE id = ?
      `,
      [req.user.id],
    )
    return res.json(publicUser(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить клавишу') })
  }
})

app.post('/api/gibdd/cabinet/reminders', authMiddleware, requireGibdd, async (req, res) => {
  const body = String(req.body?.body ?? '').trim()
  const dueAt = String(req.body?.dueAt ?? '').trim()
  if (!body) {
    return res.status(400).json({ error: 'Напишите напоминание' })
  }
  try {
    const result = await dbRun(
      'INSERT INTO officer_reminders (user_id, body, due_at) VALUES (?, ?, ?)',
      [req.user.id, body.slice(0, 500), dueAt || null],
    )
    const row = await dbGet(
      'SELECT id, body, due_at AS dueAt, done, created_at AS createdAt FROM officer_reminders WHERE id = ?',
      [result.lastID],
    )
    return res.status(201).json({ ...row, done: Boolean(row.done) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось добавить напоминание') })
  }
})

app.post('/api/gibdd/cabinet/reminders/:id/done', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректное напоминание' })
  }
  try {
    const current = await dbGet('SELECT id, done FROM officer_reminders WHERE id = ? AND user_id = ?', [
      id,
      req.user.id,
    ])
    if (!current) return res.status(404).json({ error: 'Напоминание не найдено' })
    const next = current.done ? 0 : 1
    await dbRun('UPDATE officer_reminders SET done = ? WHERE id = ?', [next, id])
    return res.json({ ok: true, done: Boolean(next) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось обновить напоминание') })
  }
})

app.delete('/api/gibdd/cabinet/reminders/:id', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректное напоминание' })
  }
  try {
    const result = await dbRun('DELETE FROM officer_reminders WHERE id = ? AND user_id = ?', [id, req.user.id])
    if (!result.changes) return res.status(404).json({ error: 'Напоминание не найдено' })
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить напоминание') })
  }
})

app.post('/api/auth/password', authMiddleware, requireGibdd, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '')
  const newPassword = String(req.body?.newPassword ?? '')
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Введите текущий и новый пароль' })
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'Новый пароль слишком короткий' })
  }
  try {
    const user = await dbGet('SELECT id, password_hash FROM users WHERE id = ?', [req.user.id])
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' })
    const ok = await bcrypt.compare(currentPassword, user.password_hash)
    if (!ok) return res.status(401).json({ error: 'Текущий пароль неверный' })
    const passwordHash = await bcrypt.hash(newPassword, 10)
    await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, req.user.id])
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сменить пароль') })
  }
})

app.get('/api/gibdd/vehicles', authMiddleware, requireGibdd, async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  const wantedOnly = String(req.query.wanted ?? '') === '1'
  try {
    let sql = `${VEHICLE_LIST_SQL}`
    const params = []
    const where = []
    if (q) {
      where.push('(v.plate_number LIKE ? OR v.model LIKE ? OR v.color LIKE ?)')
      const like = `%${q}%`
      params.push(like, like, like)
    }
    if (wantedOnly) {
      where.push('w.id IS NOT NULL')
    }
    if (where.length) {
      sql += ` WHERE ${where.join(' AND ')}`
    }
    sql += ' ORDER BY isWanted DESC, v.id DESC LIMIT 300'
    const rows = await dbAll(sql, params)
    return res.json(
      rows.map((row) => ({
        ...row,
        isWanted: Boolean(row.isWanted),
      })),
    )
  } catch {
    return res.status(500).json({ error: 'Ошибка загрузки транспорта' })
  }
})

app.get('/api/gibdd/summary', authMiddleware, requireGibdd, async (_req, res) => {
  try {
    const [vehicles, wanted, protocols, resolutions] = await Promise.all([
      dbGet('SELECT COUNT(*) AS n FROM vehicles'),
      dbGet("SELECT COUNT(*) AS n FROM wanted_alerts WHERE status = 'active'"),
      dbGet('SELECT COUNT(*) AS n FROM ap_protocols'),
      dbGet('SELECT COUNT(*) AS n FROM ap_resolutions'),
    ])
    const wantedList = await dbAll(`${VEHICLE_LIST_SQL} WHERE w.id IS NOT NULL ORDER BY w.id DESC LIMIT 8`)
    const recentProtocols = await dbAll(`${PROTOCOL_LIST_SQL} ORDER BY p.id DESC LIMIT 5`)
    const recentResolutions = await dbAll(`${RESOLUTION_LIST_SQL} ORDER BY r.id DESC LIMIT 5`)
    const [nextProtocolNumber, nextResolutionNumber] = await Promise.all([
      nextDocNumber('SELECT number FROM ap_protocols WHERE number LIKE ?', '35АП'),
      nextDocNumber('SELECT number FROM ap_resolutions WHERE number LIKE ?', 'П'),
    ])
    return res.json({
      vehicles: vehicles?.n || 0,
      wanted: wanted?.n || 0,
      protocols: protocols?.n || 0,
      resolutions: resolutions?.n || 0,
      wantedList: wantedList.map((row) => ({ ...row, isWanted: Boolean(row.isWanted) })),
      recentProtocols: recentProtocols.map(expandProtocol),
      recentResolutions: recentResolutions.map(expandResolution),
      nextProtocolNumber,
      nextResolutionNumber,
    })
  } catch {
    return res.status(500).json({ error: 'Не удалось собрать сводку' })
  }
})

app.get('/api/gibdd/lookup', authMiddleware, requireGibdd, async (req, res) => {
  const plate = normalizePlate(req.query.plate)
  if (!plate) {
    return res.status(400).json({ error: 'Укажите госномер' })
  }
  try {
    const like = `%${plate}%`
    const vehicle = await dbGet(
      `${VEHICLE_LIST_SQL} WHERE REPLACE(UPPER(v.plate_number), ' ', '') LIKE ?`,
      [like],
    )
    const protocols = await dbAll(
      `${PROTOCOL_LIST_SQL} WHERE REPLACE(UPPER(COALESCE(p.plate_number, '')), ' ', '') LIKE ? ORDER BY p.id DESC LIMIT 20`,
      [like],
    )
    const resolutions = await dbAll(
      `${RESOLUTION_LIST_SQL} WHERE REPLACE(UPPER(COALESCE(r.plate_number, '')), ' ', '') LIKE ? ORDER BY r.id DESC LIMIT 20`,
      [like],
    )
    const actions = await dbAll(
      `
        SELECT a.id, a.plate_number AS plateNumber, a.kind, a.reason,
          a.created_at AS createdAt, a.cleared_at AS clearedAt, ${OFFICER_NAME_SQL} AS createdBy
        FROM vehicle_actions a
        JOIN users u ON u.id = a.created_by
        WHERE REPLACE(UPPER(a.plate_number), ' ', '') LIKE ?
        ORDER BY a.id DESC LIMIT 20
      `,
      [like],
    )
    const feed = [
      ...(vehicle?.isWanted
        ? [
            {
              type: 'wanted',
              at: vehicle.wantedAt,
              title: `Розыск: ${vehicle.wantedReason || 'ориентировка'}`,
            },
          ]
        : []),
      ...protocols.map((row) => ({
        type: 'protocol',
        at: row.createdAt || row.issuedAt,
        title: `Протокол ${row.number} · ${row.article}`,
      })),
      ...resolutions.map((row) => ({
        type: 'resolution',
        at: row.createdAt || row.issuedAt,
        title: `Постановление ${row.number} · ${row.article}`,
      })),
      ...actions.map((row) => ({
        type: row.kind,
        at: row.createdAt,
        title: `${row.kind === 'evac' ? 'Эвакуация' : 'Запрет эксплуатации'}: ${row.reason}`,
      })),
    ].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    return res.json({
      plate,
      vehicle: vehicle ? { ...vehicle, isWanted: Boolean(vehicle.isWanted) } : null,
      protocols: protocols.map(expandProtocol),
      resolutions: resolutions.map(expandResolution),
      actions,
      feed,
    })
  } catch {
    return res.status(500).json({ error: 'Не удалось выполнить проверку' })
  }
})

app.get('/api/gibdd/duty-log', authMiddleware, requireGibdd, async (_req, res) => {
  try {
    const rows = await dbAll(
      `
        SELECT r.id, r.body, r.subject, r.number, r.status, r.created_at AS createdAt,
          ${OFFICER_NAME_SQL} AS nickname, 0 AS pinned
        FROM reports r
        JOIN users u ON u.id = r.created_by
        ORDER BY r.id DESC
        LIMIT 40
      `,
    )
    return res.json(rows)
  } catch {
    return res.status(500).json({ error: 'Не удалось загрузить журнал смены' })
  }
})

app.post('/api/gibdd/duty-log', authMiddleware, requireGibdd, async (_req, res) => {
  return res.status(403).json({ error: 'Записи смены оформляются служебным рапортом' })
})

app.post('/api/gibdd/duty-log/:id/pin', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректная запись' })
  }
  try {
    const current = await dbGet('SELECT id, pinned FROM duty_log WHERE id = ?', [id])
    if (!current) return res.status(404).json({ error: 'Запись не найдена' })
    const next = current.pinned ? 0 : 1
    await dbRun('UPDATE duty_log SET pinned = ? WHERE id = ?', [next, id])
    return res.json({ ok: true, pinned: Boolean(next) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось закрепить запись') })
  }
})

app.get('/api/gibdd/ops', authMiddleware, requireGibdd, async (req, res) => {
  try {
    const myPatrol = await dbGet(
      `
        SELECT p.id, p.vehicle, p.district, p.crew, p.started_at AS startedAt, ${OFFICER_NAME_SQL} AS nickname
        FROM patrols p
        JOIN users u ON u.id = p.user_id
        WHERE p.user_id = ? AND p.ended_at IS NULL
      `,
      [req.user.id],
    )
    const patrols = await dbAll(
      `
        SELECT p.id, p.user_id AS userId, p.vehicle, p.district, p.crew, p.started_at AS startedAt, ${OFFICER_NAME_SQL} AS nickname
        FROM patrols p
        JOIN users u ON u.id = p.user_id
        WHERE p.ended_at IS NULL
        ORDER BY p.id DESC
      `,
    )
    const statuses = await dbAll(
      `
        SELECT s.user_id AS userId, s.status, s.updated_at AS updatedAt, ${OFFICER_NAME_SQL} AS nickname
        FROM officer_status s
        JOIN users u ON u.id = s.user_id
        ORDER BY s.updated_at DESC
      `,
    )
    const backups = await dbAll(
      `
        SELECT b.id, b.plate_number AS plateNumber, b.location, b.created_at AS createdAt, ${OFFICER_NAME_SQL} AS nickname
        FROM backup_calls b
        JOIN users u ON u.id = b.user_id
        WHERE b.resolved_at IS NULL
        ORDER BY b.id DESC
      `,
    )
    const pinnedWanted = await dbAll(
      `${VEHICLE_LIST_SQL} WHERE w.id IS NOT NULL AND COALESCE(w.pinned, 0) = 1 ORDER BY w.id DESC`,
    )
    const unpaid = await dbAll(
      `
        ${RESOLUTION_LIST_SQL}
        WHERE r.decision = 'штраф'
          AND COALESCE(r.paid, 0) = 0
          AND date(r.issued_at, '+60 days') <= date('now')
        ORDER BY r.issued_at ASC
        LIMIT 30
      `,
    )
    const drafts = await dbAll('SELECT kind, payload, updated_at AS updatedAt FROM drafts WHERE user_id = ?', [
      req.user.id,
    ])
    return res.json({
      myPatrol,
      patrols,
      statuses,
      backups,
      pinnedWanted: pinnedWanted.map((row) => ({ ...row, isWanted: true })),
      unpaid: unpaid.map(expandResolution),
      drafts: drafts.map((row) => {
        let payload
        try {
          payload = JSON.parse(row.payload || '{}')
        } catch {
          payload = {}
        }
        return { kind: row.kind, payload, updatedAt: row.updatedAt }
      }),
    })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось загрузить оперативную сводку') })
  }
})

app.post('/api/gibdd/patrols', authMiddleware, requireGibdd, async (req, res) => {
  const vehicle = String(req.body?.vehicle ?? '').trim()
  const district = String(req.body?.district ?? '').trim()
  const crew = String(req.body?.crew ?? '').trim()
  if (!vehicle || !district || !crew) {
    return res.status(400).json({ error: 'Укажите машину ДПС, район и экипаж' })
  }
  try {
    await dbRun('UPDATE patrols SET ended_at = CURRENT_TIMESTAMP WHERE user_id = ? AND ended_at IS NULL', [
      req.user.id,
    ])
    const result = await dbRun(
      'INSERT INTO patrols (user_id, vehicle, district, crew) VALUES (?, ?, ?, ?)',
      [req.user.id, vehicle.slice(0, 80), district.slice(0, 120), crew.slice(0, 200)],
    )
    const row = await dbGet(
      `
        SELECT p.id, p.vehicle, p.district, p.crew, p.started_at AS startedAt, ${OFFICER_NAME_SQL} AS nickname
        FROM patrols p JOIN users u ON u.id = p.user_id WHERE p.id = ?
      `,
      [result.lastID],
    )
    io.emit('ops:patrol', { type: 'start', patrol: row })
    return res.status(201).json(row)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось открыть смену') })
  }
})

app.post('/api/gibdd/patrols/:id/end', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректная смена' })
  }
  try {
    const patrol = await dbGet('SELECT * FROM patrols WHERE id = ? AND user_id = ? AND ended_at IS NULL', [
      id,
      req.user.id,
    ])
    if (!patrol) return res.status(404).json({ error: 'Активная смена не найдена' })
    const startedAt = patrol.started_at
    const [protocols, resolutions, wanted, actions, accidents] = await Promise.all([
      dbGet('SELECT COUNT(*) AS n FROM ap_protocols WHERE created_by = ? AND created_at >= ?', [
        req.user.id,
        startedAt,
      ]),
      dbGet('SELECT COUNT(*) AS n FROM ap_resolutions WHERE created_by = ? AND created_at >= ?', [
        req.user.id,
        startedAt,
      ]),
      dbGet(
        "SELECT COUNT(*) AS n FROM wanted_alerts WHERE created_by = ? AND created_at >= ? AND status = 'active'",
        [req.user.id, startedAt],
      ),
      dbGet('SELECT COUNT(*) AS n FROM vehicle_actions WHERE created_by = ? AND created_at >= ?', [
        req.user.id,
        startedAt,
      ]),
      dbGet(
        "SELECT COUNT(*) AS n FROM reports WHERE created_by = ? AND created_at >= ? AND (body LIKE '%ДТП%' OR body LIKE '%дтп%' OR subject LIKE '%ДТП%')",
        [req.user.id, startedAt],
      ),
    ])
    await dbRun('UPDATE patrols SET ended_at = CURRENT_TIMESTAMP WHERE id = ?', [id])
    const report = {
      patrolId: id,
      startedAt,
      protocols: protocols?.n || 0,
      resolutions: resolutions?.n || 0,
      wanted: wanted?.n || 0,
      actions: actions?.n || 0,
      accidents: accidents?.n || 0,
    }
    const number = await nextDocNumber('SELECT number FROM reports WHERE number LIKE ?', 'Р')
    const profile = await readProfile(req.user.id)
    const bodyText = [
      `Докладываю об окончании службы.`,
      `Наряд: ${patrol.vehicle}, район / пост: ${patrol.district}, экипаж: ${patrol.crew}.`,
      `За смену составлено протоколов: ${report.protocols}, постановлений: ${report.resolutions}.`,
      `Розыск: ${report.wanted}, ограничений: ${report.actions}, отметок о ДТП: ${report.accidents}.`,
    ].join(' ')
    const saved = await insertReport({
      userId: req.user.id,
      number,
      issuedAt: new Date().toISOString().slice(0, 10),
      addressee: 'Начальнику УГИБДД по Нижегородской области',
      subject: 'Рапорт об окончании смены',
      body: bodyText,
      details: {
        officerRank: profile.rank,
        officerTitle: profile.position,
        officerUnit: profile.unit,
        city: 'г. Нижний Новгород',
        patrolVehicle: patrol.vehicle,
        patrolDistrict: patrol.district,
        patrolCrew: patrol.crew,
      },
    })
    io.emit('ops:patrol', { type: 'end', patrolId: id, userId: req.user.id })
    return res.json({ ...report, document: saved })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось закрыть смену') })
  }
})

app.put('/api/gibdd/status', authMiddleware, requireGibdd, async (req, res) => {
  const allowed = ['line', 'review', 'office', 'lunch', 'off']
  const status = String(req.body?.status ?? '').trim()
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: 'Некорректный статус' })
  }
  try {
    if (status === 'off') {
      await dbRun('DELETE FROM officer_status WHERE user_id = ?', [req.user.id])
      const payload = { userId: req.user.id, nickname: officerLabel(req.user), status: 'off' }
      io.emit('ops:status', payload)
      return res.json(payload)
    }
    await dbRun(
      `
        INSERT INTO officer_status (user_id, status, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = CURRENT_TIMESTAMP
      `,
      [req.user.id, status],
    )
    const payload = { userId: req.user.id, nickname: officerLabel(req.user), status }
    io.emit('ops:status', payload)
    return res.json(payload)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сменить статус') })
  }
})

app.post('/api/gibdd/backup', authMiddleware, requireGibdd, async (req, res) => {
  const location = String(req.body?.location ?? '').trim()
  const plateNumber = normalizePlate(req.body?.plate)
  if (!location) {
    return res.status(400).json({ error: 'Укажите место' })
  }
  try {
    const result = await dbRun(
      'INSERT INTO backup_calls (user_id, plate_number, location) VALUES (?, ?, ?)',
      [req.user.id, plateNumber || null, location.slice(0, 200)],
    )
    const row = await dbGet(
      `
        SELECT b.id, b.plate_number AS plateNumber, b.location, b.created_at AS createdAt, ${OFFICER_NAME_SQL} AS nickname
        FROM backup_calls b JOIN users u ON u.id = b.user_id WHERE b.id = ?
      `,
      [result.lastID],
    )
    const onLine = await dbAll("SELECT user_id AS userId FROM officer_status WHERE status = 'line'")
    io.emit('ops:backup', {
      ...row,
      onLineUserIds: onLine.map((item) => Number(item.userId)),
    })
    return res.status(201).json(row)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось вызвать подмогу') })
  }
})

app.post('/api/gibdd/backup/:id/resolve', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный вызов' })
  }
  try {
    const result = await dbRun(
      'UPDATE backup_calls SET resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND resolved_at IS NULL',
      [id],
    )
    if (!result.changes) return res.status(404).json({ error: 'Вызов не найден' })
    io.emit('ops:backup-clear', { id })
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось закрыть вызов') })
  }
})

app.post('/api/gibdd/actions', authMiddleware, requireGibdd, async (req, res) => {
  const plateNumber = normalizePlate(req.body?.plateNumber)
  const kind = String(req.body?.kind ?? '').trim()
  const reason = String(req.body?.reason ?? '').trim()
  if (!plateNumber || !reason || !['ban', 'evac'].includes(kind)) {
    return res.status(400).json({ error: 'Укажите госномер, вид и основание' })
  }
  try {
    const result = await dbRun(
      'INSERT INTO vehicle_actions (plate_number, kind, reason, created_by) VALUES (?, ?, ?, ?)',
      [plateNumber, kind, reason.slice(0, 500), req.user.id],
    )
    const row = await dbGet(
      `
        SELECT a.id, a.plate_number AS plateNumber, a.kind, a.reason,
          a.created_at AS createdAt, a.cleared_at AS clearedAt, ${OFFICER_NAME_SQL} AS createdBy
        FROM vehicle_actions a JOIN users u ON u.id = a.created_by WHERE a.id = ?
      `,
      [result.lastID],
    )
    return res.status(201).json(row)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось внести ограничение') })
  }
})

app.post('/api/gibdd/actions/:id/clear', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректная запись' })
  }
  try {
    const result = await dbRun(
      'UPDATE vehicle_actions SET cleared_at = CURRENT_TIMESTAMP WHERE id = ? AND cleared_at IS NULL',
      [id],
    )
    if (!result.changes) return res.status(404).json({ error: 'Активное ограничение не найдено' })
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось снять ограничение') })
  }
})

app.get('/api/gibdd/driver', authMiddleware, requireGibdd, async (req, res) => {
  const name = String(req.query.name ?? '').trim()
  if (name.length < 2) {
    return res.status(400).json({ error: 'Введите ФИО или часть имени' })
  }
  try {
    const like = `%${name}%`
    const protocols = await dbAll(
      `${PROTOCOL_LIST_SQL} WHERE p.offender_name LIKE ? ORDER BY p.id DESC LIMIT 50`,
      [like],
    )
    const resolutions = await dbAll(
      `${RESOLUTION_LIST_SQL} WHERE r.offender_name LIKE ? ORDER BY r.id DESC LIMIT 50`,
      [like],
    )
    return res.json({
      query: name,
      hits: protocols.length + resolutions.length,
      licenseRevoked: resolutions.filter((row) => row.decision === 'лишение').length,
      protocols: protocols.map(expandProtocol),
      resolutions: resolutions.map(expandResolution),
    })
  } catch {
    return res.status(500).json({ error: 'Не удалось открыть карточку' })
  }
})

app.put('/api/gibdd/drafts', authMiddleware, requireGibdd, async (req, res) => {
  const kind = String(req.body?.kind ?? '').trim()
  if (!['protocols', 'resolutions'].includes(kind)) {
    return res.status(400).json({ error: 'Некорректный черновик' })
  }
  try {
    await dbRun(
      `
        INSERT INTO drafts (user_id, kind, payload, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, kind) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP
      `,
      [req.user.id, kind, JSON.stringify(req.body?.payload ?? {})],
    )
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить черновик') })
  }
})

app.delete('/api/gibdd/drafts/:kind', authMiddleware, requireGibdd, async (req, res) => {
  const kind = String(req.params.kind ?? '').trim()
  try {
    await dbRun('DELETE FROM drafts WHERE user_id = ? AND kind = ?', [req.user.id, kind])
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить черновик') })
  }
})

app.post('/api/gibdd/vehicles/:id/pin-wanted', authMiddleware, requireGibdd, async (req, res) => {
  const vehicleId = Number(req.params.id)
  if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор ТС' })
  }
  try {
    const current = await dbGet(
      "SELECT id, pinned FROM wanted_alerts WHERE vehicle_id = ? AND status = 'active'",
      [vehicleId],
    )
    if (!current) return res.status(404).json({ error: 'Активный розыск не найден' })
    const next = current.pinned ? 0 : 1
    await dbRun('UPDATE wanted_alerts SET pinned = ? WHERE id = ?', [next, current.id])
    return res.json({ ok: true, pinned: Boolean(next) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось закрепить ориентировку') })
  }
})

app.post('/api/gibdd/resolutions/:id/paid', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор' })
  }
  const paid = req.body?.paid === false ? 0 : 1
  try {
    const result = await dbRun('UPDATE ap_resolutions SET paid = ? WHERE id = ?', [paid, id])
    if (!result.changes) return res.status(404).json({ error: 'Постановление не найдено' })
    const row = await dbGet(`${RESOLUTION_LIST_SQL} WHERE r.id = ?`, [id])
    return res.json(expandResolution(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось отметить оплату') })
  }
})

app.post('/api/gibdd/vehicles', authMiddleware, requireGibdd, async (req, res) => {
  const plateNumber = normalizePlate(req.body?.plateNumber)
  const color = String(req.body?.color ?? '').trim()
  const model = String(req.body?.model ?? '').trim()

  if (!plateNumber || !color || !model) {
    return res.status(400).json({ error: 'Укажите номер, цвет и модель' })
  }

  try {
    const result = await dbRun(
      `
        INSERT INTO vehicles (plate_number, color, model, created_by)
        VALUES (?, ?, ?, ?)
      `,
      [plateNumber, color, model, req.user.id],
    )
    const row = await dbGet(`${VEHICLE_LIST_SQL} WHERE v.id = ?`, [result.lastID])
    return res.status(201).json({ ...row, isWanted: Boolean(row?.isWanted) })
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'ТС с таким номером уже есть в базе' })
    }
    return res.status(500).json({ error: publicError(err, 'Не удалось внести ТС') })
  }
})

app.post('/api/gibdd/vehicles/:id/wanted', authMiddleware, requireGibdd, async (req, res) => {
  const vehicleId = Number(req.params.id)
  const reason = String(req.body?.reason ?? '').trim() || 'Объявлен в розыск'
  if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор ТС' })
  }

  try {
    const vehicle = await dbGet('SELECT id FROM vehicles WHERE id = ?', [vehicleId])
    if (!vehicle) {
      return res.status(404).json({ error: 'ТС не найдено' })
    }
    const already = await dbGet(
      "SELECT id FROM wanted_alerts WHERE vehicle_id = ? AND status = 'active'",
      [vehicleId],
    )
    if (already) {
      return res.status(409).json({ error: 'Это ТС уже в розыске' })
    }
    await dbRun(
      `
        INSERT INTO wanted_alerts (vehicle_id, reason, status, created_by)
        VALUES (?, ?, 'active', ?)
      `,
      [vehicleId, reason.slice(0, 500), req.user.id],
    )
    const row = await dbGet(`${VEHICLE_LIST_SQL} WHERE v.id = ?`, [vehicleId])
    return res.status(201).json({ ...row, isWanted: Boolean(row?.isWanted) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось объявить розыск') })
  }
})

app.post('/api/gibdd/vehicles/:id/clear-wanted', authMiddleware, requireGibdd, async (req, res) => {
  const vehicleId = Number(req.params.id)
  if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор ТС' })
  }

  try {
    const result = await dbRun(
      `
        UPDATE wanted_alerts
        SET status = 'cleared', cleared_at = CURRENT_TIMESTAMP
        WHERE vehicle_id = ? AND status = 'active'
      `,
      [vehicleId],
    )
    if (!result.changes) {
      return res.status(404).json({ error: 'Активный розыск по этому ТС не найден' })
    }
    const row = await dbGet(`${VEHICLE_LIST_SQL} WHERE v.id = ?`, [vehicleId])
    return res.json({ ...row, isWanted: Boolean(row?.isWanted) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось снять с розыска') })
  }
})

app.delete('/api/gibdd/vehicles/:id/wanted', authMiddleware, requireRoles('chief'), async (req, res) => {
  const vehicleId = Number(req.params.id)
  if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор ТС' })
  }
  try {
    const result = await dbRun('DELETE FROM wanted_alerts WHERE vehicle_id = ?', [vehicleId])
    if (!result.changes) {
      return res.status(404).json({ error: 'Записей розыска по этому ТС нет' })
    }
    const row = await dbGet(`${VEHICLE_LIST_SQL} WHERE v.id = ?`, [vehicleId])
    return res.json({ ...row, isWanted: Boolean(row?.isWanted) })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить ТС из базы розыска') })
  }
})

const PROTOCOL_LIST_SQL = `
  SELECT
    p.id,
    p.number,
    p.issued_at AS issuedAt,
    p.offender_name AS offenderName,
    p.plate_number AS plateNumber,
    p.article,
    p.location,
    p.notes,
    p.details,
    p.created_at AS createdAt,
    ${OFFICER_NAME_SQL} AS createdBy
  FROM ap_protocols p
  JOIN users u ON u.id = p.created_by
`

const RESOLUTION_LIST_SQL = `
  SELECT
    r.id,
    r.number,
    r.protocol_id AS protocolId,
    p.number AS protocolNumber,
    r.issued_at AS issuedAt,
    r.offender_name AS offenderName,
    r.plate_number AS plateNumber,
    r.article,
    r.amount,
    r.decision,
    r.notes,
    r.details,
    COALESCE(r.paid, 0) AS paid,
    r.created_at AS createdAt,
    ${OFFICER_NAME_SQL} AS createdBy
  FROM ap_resolutions r
  JOIN users u ON u.id = r.created_by
  LEFT JOIN ap_protocols p ON p.id = r.protocol_id
`

function expandDetails(row) {
  if (!row) return row
  try {
    const extra = row.details ? JSON.parse(row.details) : {}
    const createdBy = row.createdBy
    return { ...row, ...extra, details: undefined, createdBy }
  } catch {
    return { ...row, details: undefined }
  }
}

function expandResolution(row) {
  const expanded = expandDetails(row)
  if (!expanded) return expanded
  return { ...expanded, paid: Boolean(expanded.paid) }
}

function expandProtocol(row) {
  return expandDetails(row)
}

const RESOLUTION_DETAIL_KEYS = [
  'hearingPlace',
  'officerTitle',
  'officerRank',
  'departmentAddress',
  'birthDate',
  'birthPlace',
  'citizenship',
  'speaksRussian',
  'idDocType',
  'idDocNumber',
  'idDocIssued',
  'regAddress',
  'factAddress',
  'phone',
  'job',
  'vehicleModel',
  'offenseAt',
  'offensePlace',
  'pddClause',
  'damages',
  'insurance',
  'amountWords',
  'uin',
  'inn',
  'kpp',
  'bik',
  'account',
  'kbk',
  'oktmo',
  'offenderSignature',
  'officerSignature',
]

function sanitizeSignature(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (!/^data:image\/(png|jpeg);base64,/.test(text)) return ''
  if (text.length > 400000) return ''
  return text
}

const SIGNATURE_KEYS = ['offenderSignature', 'officerSignature', 'copySignature']

function pickDetails(body, keys) {
  const details = {}
  for (const key of keys) {
    if (body?.[key] === undefined || body?.[key] === '') continue
    if (SIGNATURE_KEYS.includes(key)) {
      const signature = sanitizeSignature(body[key])
      if (signature) details[key] = signature
      continue
    }
    details[key] = body[key]
  }
  return details
}

const PROTOCOL_DETAIL_KEYS = [
  'series',
  'composedTime',
  'composedPlace',
  'officerTitle',
  'officerRank',
  'officerUnit',
  'lastName',
  'firstName',
  'patronymic',
  'birthDate',
  'birthPlace',
  'speaksRussian',
  'regAddress',
  'phone',
  'factAddress',
  'factPhone',
  'job',
  'jobAddress',
  'jobPhone',
  'jobTitle',
  'idDocType',
  'idDocNumber',
  'idDocIssued',
  'stsNumber',
  'stsIssued',
  'ownerName',
  'ownerAddress',
  'vehicleModel',
  'vehicleRegPlace',
  'offenseAt',
  'offenseTime',
  'offensePlace',
  'pddClause',
  'techDevice',
  'articlePart',
  'witnesses',
  'attachments',
  'hearingPlace',
  'hearingAt',
  'offenderExplanation',
  'comments',
  'residencePetition',
  'refusedToSign',
  'offenderSignature',
  'officerSignature',
  'copySignature',
]

function pickProtocolDetails(body) {
  return pickDetails(body, PROTOCOL_DETAIL_KEYS)
}

function personName(body) {
  const parts = [body?.lastName, body?.firstName, body?.patronymic]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
  if (parts.length) return parts.join(' ')
  return String(body?.offenderName ?? '').trim()
}

function pickResolutionDetails(body) {
  return pickDetails(body, RESOLUTION_DETAIL_KEYS)
}

app.get('/api/gibdd/protocols', authMiddleware, requireGibdd, async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  const plate = normalizePlate(req.query.plate)
  try {
    let sql = PROTOCOL_LIST_SQL
    const params = []
    const where = []
    if (q) {
      where.push('(p.number LIKE ? OR p.offender_name LIKE ? OR p.plate_number LIKE ? OR p.article LIKE ?)')
      const like = `%${q}%`
      params.push(like, like, like, like)
    }
    if (plate) {
      where.push("REPLACE(UPPER(COALESCE(p.plate_number, '')), ' ', '') LIKE ?")
      params.push(`%${plate}%`)
    }
    if (where.length) {
      sql += ` WHERE ${where.join(' AND ')}`
    }
    sql += ' ORDER BY p.id DESC LIMIT 300'
    const rows = await dbAll(sql, params)
    return res.json(rows.map(expandProtocol))
  } catch {
    return res.status(500).json({ error: 'Ошибка загрузки протоколов' })
  }
})

app.post('/api/gibdd/protocols', authMiddleware, requireGibdd, async (req, res) => {
  const number = String(req.body?.number ?? '').trim()
  const issuedAt = String(req.body?.issuedAt ?? '').trim() || new Date().toISOString().slice(0, 10)
  const offenderName = personName(req.body)
  const plateNumber = String(req.body?.plateNumber ?? '').trim().toUpperCase()
  const article = String(req.body?.article ?? '').trim()
  const location = String(req.body?.composedPlace || req.body?.offensePlace || req.body?.location || '').trim()
  const notes = String(req.body?.notes ?? '').trim()

  if (!number || !offenderName || !article) {
    return res.status(400).json({ error: 'Укажите номер протокола, нарушителя и статью' })
  }

  try {
    const details = pickProtocolDetails(req.body)
    const result = await dbRun(
      `
        INSERT INTO ap_protocols (
          number, issued_at, offender_name, plate_number, article, location, notes, details, created_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        number,
        issuedAt,
        offenderName,
        plateNumber || null,
        article,
        location || null,
        notes || null,
        JSON.stringify(details),
        req.user.id,
      ],
    )
    const row = await dbGet(`${PROTOCOL_LIST_SQL} WHERE p.id = ?`, [result.lastID])
    return res.status(201).json(expandProtocol(row))
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Протокол с таким номером уже есть' })
    }
    return res.status(500).json({ error: publicError(err, 'Не удалось внести протокол') })
  }
})

app.patch('/api/gibdd/protocols/:id/signatures', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор протокола' })
  }
  try {
    const current = await dbGet('SELECT id, details FROM ap_protocols WHERE id = ?', [id])
    if (!current) {
      return res.status(404).json({ error: 'Протокол не найден' })
    }
    let details = {}
    try {
      details = current.details ? JSON.parse(current.details) : {}
    } catch {
      details = {}
    }
    for (const key of SIGNATURE_KEYS) {
      if (!(key in req.body)) continue
      const signature = sanitizeSignature(req.body[key])
      if (signature) details[key] = signature
      else delete details[key]
    }
    await dbRun('UPDATE ap_protocols SET details = ? WHERE id = ?', [JSON.stringify(details), id])
    const row = await dbGet(`${PROTOCOL_LIST_SQL} WHERE p.id = ?`, [id])
    return res.json(expandProtocol(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить подписи') })
  }
})

app.delete('/api/gibdd/protocols/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор протокола' })
  }
  try {
    await dbRun('UPDATE ap_resolutions SET protocol_id = NULL WHERE protocol_id = ?', [id])
    const result = await dbRun('DELETE FROM ap_protocols WHERE id = ?', [id])
    if (!result.changes) {
      return res.status(404).json({ error: 'Протокол не найден' })
    }
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить протокол') })
  }
})

app.get('/api/gibdd/resolutions', authMiddleware, requireGibdd, async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  const plate = normalizePlate(req.query.plate)
  try {
    let sql = RESOLUTION_LIST_SQL
    const params = []
    const where = []
    if (q) {
      where.push('(r.number LIKE ? OR r.offender_name LIKE ? OR r.plate_number LIKE ? OR r.article LIKE ? OR p.number LIKE ?)')
      const like = `%${q}%`
      params.push(like, like, like, like, like)
    }
    if (plate) {
      where.push("REPLACE(UPPER(COALESCE(r.plate_number, '')), ' ', '') LIKE ?")
      params.push(`%${plate}%`)
    }
    if (where.length) {
      sql += ` WHERE ${where.join(' AND ')}`
    }
    sql += ' ORDER BY r.id DESC LIMIT 300'
    const rows = await dbAll(sql, params)
    return res.json(rows.map(expandResolution))
  } catch {
    return res.status(500).json({ error: 'Ошибка загрузки постановлений' })
  }
})

app.post('/api/gibdd/resolutions', authMiddleware, requireGibdd, async (req, res) => {
  const number = String(req.body?.number ?? '').trim()
  const protocolIdRaw = req.body?.protocolId
  const protocolId = protocolIdRaw ? Number(protocolIdRaw) : null
  const issuedAt = String(req.body?.issuedAt ?? '').trim() || new Date().toISOString().slice(0, 10)
  const offenderName = String(req.body?.offenderName ?? '').trim()
  const plateNumber = String(req.body?.plateNumber ?? '').trim().toUpperCase()
  const article = String(req.body?.article ?? '').trim()
  const amount = req.body?.amount === '' || req.body?.amount == null ? null : Number(req.body.amount)
  const decision = String(req.body?.decision ?? 'штраф').trim()
  const notes = String(req.body?.notes ?? '').trim()

  if (!number || !offenderName || !article) {
    return res.status(400).json({ error: 'Укажите номер постановления, нарушителя и статью' })
  }
  if (!['штраф', 'предупреждение', 'лишение'].includes(decision)) {
    return res.status(400).json({ error: 'Некорректный вид постановления' })
  }
  if (protocolId != null && (!Number.isInteger(protocolId) || protocolId <= 0)) {
    return res.status(400).json({ error: 'Некорректная ссылка на протокол' })
  }

  try {
    if (protocolId) {
      const protocol = await dbGet('SELECT id FROM ap_protocols WHERE id = ?', [protocolId])
      if (!protocol) {
        return res.status(400).json({ error: 'Указанный протокол не найден' })
      }
    }
    const details = pickResolutionDetails(req.body)
    if (!details.uin) details.uin = number
    const result = await dbRun(
      `
        INSERT INTO ap_resolutions (
          number, protocol_id, issued_at, offender_name, plate_number, article, amount, decision, notes, details, created_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        number,
        protocolId,
        issuedAt,
        offenderName,
        plateNumber || null,
        article,
        Number.isFinite(amount) ? amount : null,
        decision,
        notes || null,
        JSON.stringify(details),
        req.user.id,
      ],
    )
    const row = await dbGet(`${RESOLUTION_LIST_SQL} WHERE r.id = ?`, [result.lastID])
    return res.status(201).json(expandResolution(row))
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Постановление с таким номером уже есть' })
    }
    return res.status(500).json({ error: publicError(err, 'Не удалось внести постановление') })
  }
})

app.patch('/api/gibdd/resolutions/:id/signatures', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор постановления' })
  }
  try {
    const current = await dbGet('SELECT id, details FROM ap_resolutions WHERE id = ?', [id])
    if (!current) {
      return res.status(404).json({ error: 'Постановление не найдено' })
    }
    let details = {}
    try {
      details = current.details ? JSON.parse(current.details) : {}
    } catch {
      details = {}
    }
    if ('offenderSignature' in req.body) {
      const signature = sanitizeSignature(req.body.offenderSignature)
      if (signature) details.offenderSignature = signature
      else delete details.offenderSignature
    }
    if ('officerSignature' in req.body) {
      const signature = sanitizeSignature(req.body.officerSignature)
      if (signature) details.officerSignature = signature
      else delete details.officerSignature
    }
    await dbRun('UPDATE ap_resolutions SET details = ? WHERE id = ?', [JSON.stringify(details), id])
    const row = await dbGet(`${RESOLUTION_LIST_SQL} WHERE r.id = ?`, [id])
    return res.json(expandResolution(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить подписи') })
  }
})

app.delete('/api/gibdd/resolutions/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор постановления' })
  }
  try {
    const result = await dbRun('DELETE FROM ap_resolutions WHERE id = ?', [id])
    if (!result.changes) {
      return res.status(404).json({ error: 'Постановление не найдено' })
    }
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить постановление') })
  }
})

app.get('/api/messages', authMiddleware, requireGibdd, async (req, res) => {
  const channelId = Number(req.query.channelId)
  try {
    const rows = await dbAll(
      `
        SELECT m.id, m.body, m.created_at as createdAt, m.channel_id AS channelId,
          ${OFFICER_NAME_SQL} AS nickname, u.organization
        FROM messages m
        JOIN users u ON u.id = m.user_id
        WHERE (? IS NULL OR m.channel_id = ?)
        ORDER BY m.id ASC
        LIMIT 200
      `,
      [Number.isInteger(channelId) && channelId > 0 ? channelId : null, Number.isInteger(channelId) && channelId > 0 ? channelId : null],
    )
    return res.json(rows)
  } catch {
    return res.status(500).json({ error: 'Ошибка загрузки сообщений' })
  }
})

function publicChannel(row) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    radioMode: Number(row.radio_mode) === 1,
    createdAt: row.created_at,
  }
}

app.get('/api/channels', authMiddleware, requireGibdd, async (_req, res) => {
  try {
    const rows = await dbAll('SELECT * FROM channels ORDER BY kind, id')
    return res.json(rows.map(publicChannel))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось загрузить каналы') })
  }
})

app.post('/api/channels', authMiddleware, requireRoles('chief'), async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 64)
  const kind = req.body?.kind === 'voice' ? 'voice' : 'text'
  const radioMode = kind === 'voice' && req.body?.radioMode ? 1 : 0
  if (!name) {
    return res.status(400).json({ error: 'Укажите название канала' })
  }
  try {
    const result = await dbRun(
      'INSERT INTO channels (kind, name, radio_mode, created_by) VALUES (?, ?, ?, ?)',
      [kind, name, radioMode, req.user.id],
    )
    const row = await dbGet('SELECT * FROM channels WHERE id = ?', [result.lastID])
    io.emit('channels:update')
    return res.status(201).json(publicChannel(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось создать канал') })
  }
})

app.patch('/api/channels/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный канал' })
  }
  try {
    const current = await dbGet('SELECT * FROM channels WHERE id = ?', [id])
    if (!current) return res.status(404).json({ error: 'Канал не найден' })
    const name = req.body?.name != null ? String(req.body.name).trim().slice(0, 64) : current.name
    if (!name) return res.status(400).json({ error: 'Укажите название канала' })
    const radioMode =
      current.kind === 'voice' && req.body?.radioMode !== undefined
        ? req.body.radioMode
          ? 1
          : 0
        : current.radio_mode
    await dbRun('UPDATE channels SET name = ?, radio_mode = ? WHERE id = ?', [name, radioMode, id])
    const row = await dbGet('SELECT * FROM channels WHERE id = ?', [id])
    io.emit('channels:update')
    return res.json(publicChannel(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось изменить канал') })
  }
})

app.delete('/api/channels/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный канал' })
  }
  try {
    const current = await dbGet('SELECT * FROM channels WHERE id = ?', [id])
    if (!current) return res.status(404).json({ error: 'Канал не найден' })
    const sameKind = await dbAll('SELECT id FROM channels WHERE kind = ? ORDER BY id', [current.kind])
    if (sameKind.length < 2) {
      return res.status(400).json({ error: 'Нельзя удалить последний канал этого типа' })
    }
    if (current.kind === 'text') {
      const fallback = sameKind.find((item) => item.id !== id)
      await dbRun('UPDATE messages SET channel_id = ? WHERE channel_id = ?', [fallback.id, id])
    }
    for (const [socketId, member] of voiceMembers) {
      if (String(member.room) === String(id)) {
        const live = io.sockets.sockets.get(socketId)
        if (live) {
          leaveVoiceRoom(live)
          live.emit('voice:kicked', { channelId: id })
        }
      }
    }
    await dbRun('DELETE FROM channels WHERE id = ?', [id])
    io.emit('channels:update')
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить канал') })
  }
})

function sanitizeNewsPhoto(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (!/^data:image\/(png|jpeg);base64,/.test(text)) return ''
  if (text.length > 2500000) return ''
  return text
}

const REPORT_DETAIL_KEYS = [
  'officerTitle',
  'officerRank',
  'officerUnit',
  'city',
  'attachments',
  'officerSignature',
  'reviewerNote',
  'patrolVehicle',
  'patrolDistrict',
  'patrolCrew',
]

app.get('/api/news', authMiddleware, async (_req, res) => {
  try {
    const rows = await dbAll(
      `
        SELECT n.id, n.title, n.body, n.photo, n.created_at AS createdAt,
          ${OFFICER_NAME_SQL} AS author
        FROM news n
        JOIN users u ON u.id = n.created_by
        ORDER BY n.id DESC
        LIMIT 100
      `,
    )
    return res.json(rows)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось загрузить новости') })
  }
})

app.post('/api/news', authMiddleware, requireRoles('chief'), async (req, res) => {
  const title = String(req.body?.title ?? '').trim()
  const body = String(req.body?.body ?? '').trim()
  const photo = sanitizeNewsPhoto(req.body?.photo)
  if (!title || !body) {
    return res.status(400).json({ error: 'Укажите заголовок и текст новости' })
  }
  try {
    const result = await dbRun('INSERT INTO news (title, body, photo, created_by) VALUES (?, ?, ?, ?)', [
      title.slice(0, 200),
      body.slice(0, 8000),
      photo || null,
      req.user.id,
    ])
    const row = await dbGet(
      `
        SELECT n.id, n.title, n.body, n.photo, n.created_at AS createdAt,
          ${OFFICER_NAME_SQL} AS author
        FROM news n JOIN users u ON u.id = n.created_by WHERE n.id = ?
      `,
      [result.lastID],
    )
    return res.status(201).json(row)
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось опубликовать новость') })
  }
})

app.delete('/api/news/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректная новость' })
  }
  try {
    const result = await dbRun('DELETE FROM news WHERE id = ?', [id])
    if (!result.changes) return res.status(404).json({ error: 'Новость не найдена' })
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить новость') })
  }
})

app.get('/api/gibdd/reports', authMiddleware, requireGibdd, async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  try {
    let sql = REPORT_LIST_SQL
    const params = []
    if (q) {
      sql += ' WHERE (r.number LIKE ? OR r.subject LIKE ? OR r.body LIKE ? OR r.addressee LIKE ?)'
      const like = `%${q}%`
      params.push(like, like, like, like)
    }
    sql += ' ORDER BY r.id DESC LIMIT 300'
    const rows = await dbAll(sql, params)
    return res.json(rows.map(expandReport))
  } catch {
    return res.status(500).json({ error: 'Ошибка загрузки рапортов' })
  }
})

app.post('/api/gibdd/reports', authMiddleware, requireRoles('chief'), async (req, res) => {
  const issuedAt = String(req.body?.issuedAt ?? '').trim() || new Date().toISOString().slice(0, 10)
  const addressee =
    String(req.body?.addressee ?? '').trim() || 'Начальнику УГИБДД по Нижегородской области'
  const subject = String(req.body?.subject ?? '').trim()
  const body = String(req.body?.body ?? '').trim()
  if (!subject || !body) {
    return res.status(400).json({ error: 'Укажите тему и текст рапорта' })
  }
  try {
    const number =
      String(req.body?.number ?? '').trim() ||
      (await nextDocNumber('SELECT number FROM reports WHERE number LIKE ?', 'Р'))
    const details = pickDetails(req.body, REPORT_DETAIL_KEYS)
    const row = await insertReport({
      userId: req.user.id,
      number,
      issuedAt,
      addressee,
      subject: subject.slice(0, 200),
      body: body.slice(0, 8000),
      details,
    })
    return res.status(201).json(row)
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Рапорт с таким номером уже есть' })
    }
    return res.status(500).json({ error: publicError(err, 'Не удалось внести рапорт') })
  }
})

app.patch('/api/gibdd/reports/:id/signatures', authMiddleware, requireGibdd, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор рапорта' })
  }
  try {
    const current = await dbGet('SELECT id, details FROM reports WHERE id = ?', [id])
    if (!current) return res.status(404).json({ error: 'Рапорт не найден' })
    let details = {}
    try {
      details = current.details ? JSON.parse(current.details) : {}
    } catch {
      details = {}
    }
    if ('officerSignature' in req.body) {
      const signature = sanitizeSignature(req.body.officerSignature)
      if (signature) details.officerSignature = signature
      else delete details.officerSignature
    }
    await dbRun('UPDATE reports SET details = ? WHERE id = ?', [JSON.stringify(details), id])
    const row = await dbGet(`${REPORT_LIST_SQL} WHERE r.id = ?`, [id])
    return res.json(expandReport(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось сохранить подпись') })
  }
})

app.post('/api/gibdd/reports/:id/status', authMiddleware, requireRoles('admin', 'chief'), async (req, res) => {
  const id = Number(req.params.id)
  const status = String(req.body?.status ?? '').trim()
  const reviewerNote = String(req.body?.reviewerNote ?? '').trim().slice(0, 1000)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор рапорта' })
  }
  if (!['approved', 'denied', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'Метка может быть: одобрен, отказан или на рассмотрении' })
  }
  try {
    const current = await dbGet('SELECT id, details FROM reports WHERE id = ?', [id])
    if (!current) return res.status(404).json({ error: 'Рапорт не найден' })
    let details = {}
    try {
      details = current.details ? JSON.parse(current.details) : {}
    } catch {
      details = {}
    }
    if (reviewerNote) details.reviewerNote = reviewerNote
    await dbRun('UPDATE reports SET status = ?, details = ? WHERE id = ?', [
      status,
      JSON.stringify(details),
      id,
    ])
    const row = await dbGet(`${REPORT_LIST_SQL} WHERE r.id = ?`, [id])
    return res.json(expandReport(row))
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось поставить метку') })
  }
})

app.delete('/api/gibdd/reports/:id', authMiddleware, requireRoles('chief'), async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный идентификатор рапорта' })
  }
  try {
    const result = await dbRun('DELETE FROM reports WHERE id = ?', [id])
    if (!result.changes) return res.status(404).json({ error: 'Рапорт не найден' })
    return res.json({ ok: true })
  } catch (err) {
    return res.status(500).json({ error: publicError(err, 'Не удалось удалить рапорт') })
  }
})

app.use((err, _req, res, _next) => {
  void _next
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Некорректный запрос' })
  }
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' })
})

io.use((socket, next) => {
  const token = socket.handshake.auth?.token
  if (!token) {
    return next(new Error('No token'))
  }
  let decoded
  try {
    decoded = jwt.verify(token, JWT_SECRET)
  } catch {
    return next(new Error('Invalid token'))
  }
  dbGet(
    `
      SELECT id, nickname, organization, role, official_name, last_name, first_name, patronymic
      FROM users WHERE id = ?
    `,
    [decoded.id],
  )
    .then((row) => {
      if (!row || !STAFF_ROLES.includes(row.role)) {
        return next(new Error('Forbidden'))
      }
      socket.user = publicUser(row)
      return next()
    })
    .catch(() => next(new Error('Invalid token')))
})

const GENERAL_VOICE_ROOM = 'dps-general'
const voiceMembers = new Map()

function voicePeerPayload(socket, room) {
  const user = socket.user
  return {
    socketId: socket.id,
    userId: user.id,
    nickname: user.nickname,
    officialName: user.officialName || '',
    organization: user.organization,
    role: user.role,
    room,
  }
}

function membersInVoiceRoom(room) {
  return [...voiceMembers.values()].filter((member) => member.room === room)
}

function publishVoiceMembers(room) {
  io.emit('voice:members', { channelId: Number(room), members: membersInVoiceRoom(room) })
}

function emitVoiceCue(socket, roomName, kind) {
  const payload = { kind, socketId: socket.id }
  socket.emit('voice:cue', payload)
  socket.to(roomName).emit('voice:cue', payload)
}

function leaveVoiceRoom(socket) {
  const member = voiceMembers.get(socket.id)
  if (!member) return
  const roomName = `voice:${member.room}`
  emitVoiceCue(socket, roomName, 'leave')
  voiceMembers.delete(socket.id)
  socket.leave(roomName)
  socket.to(roomName).emit('voice:peer-left', { socketId: socket.id })
  publishVoiceMembers(member.room)
}

const distDir = path.resolve(__dirname, '../dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next()
    res.sendFile(path.join(distDir, 'index.html'), (err) => {
      if (err) next(err)
    })
  })
}

io.on('connection', (socket) => {
  const rooms = new Set([...voiceMembers.values()].map((member) => member.room))
  for (const room of rooms) {
    socket.emit('voice:members', { channelId: Number(room), members: membersInVoiceRoom(room) })
  }

  socket.on('chat:send', async (payload) => {
    const body = String(typeof payload === 'string' ? payload : payload?.text ?? payload?.body ?? '').trim()
    if (!body || !socket.user?.id) return
    let channelId = Number(typeof payload === 'object' && payload ? payload.channelId : 0)
    try {
      if (!Number.isInteger(channelId) || channelId <= 0) {
        const fallback = await dbGet("SELECT id FROM channels WHERE kind = 'text' ORDER BY id LIMIT 1")
        channelId = fallback?.id
      }
      const channel = await dbGet("SELECT id FROM channels WHERE id = ? AND kind = 'text'", [channelId])
      if (!channel) {
        socket.emit('chat:error', 'Текстовый канал не найден')
        return
      }
      const result = await dbRun('INSERT INTO messages (user_id, body, channel_id) VALUES (?, ?, ?)', [
        socket.user.id,
        body.slice(0, 2000),
        channelId,
      ])
      const message = await dbGet(
        `
          SELECT m.id, m.body, m.created_at as createdAt, m.channel_id AS channelId,
            ${OFFICER_NAME_SQL} AS nickname, u.organization
          FROM messages m
          JOIN users u ON u.id = m.user_id
          WHERE m.id = ?
        `,
        [result.lastID],
      )
      if (message) {
        io.emit('chat:new', message)
      }
    } catch {
      socket.emit('chat:error', 'Не удалось отправить сообщение')
    }
  })

  socket.on('voice:join', async (payload) => {
    if (!STAFF_ROLES.includes(socket.user?.role)) {
      socket.emit('voice:error', 'Голосовой канал доступен инспектору и выше')
      return
    }
    const channelId = Number(payload?.channelId || payload?.room)
    try {
      const channel = await dbGet("SELECT id, name, radio_mode FROM channels WHERE id = ? AND kind = 'voice'", [
        channelId,
      ])
      if (!channel) {
        socket.emit('voice:error', 'Голосовой канал не найден')
        return
      }
      leaveVoiceRoom(socket)
      const room = String(channel.id)
      const roomName = `voice:${room}`
      const existing = membersInVoiceRoom(room)
      await socket.join(roomName)
      const peer = { ...voicePeerPayload(socket, room), radioMode: Number(channel.radio_mode) === 1 }
      voiceMembers.set(socket.id, peer)
      emitVoiceCue(socket, roomName, 'join')
      socket.emit('voice:peers', existing)
      socket.to(roomName).emit('voice:peer-joined', peer)
      publishVoiceMembers(room)
    } catch {
      socket.emit('voice:error', 'Не удалось подключиться к эфиру')
    }
  })

  socket.on('voice:leave', () => {
    leaveVoiceRoom(socket)
  })

  socket.on('voice:mute', ({ muted } = {}) => {
    const member = voiceMembers.get(socket.id)
    if (!member) return
    emitVoiceCue(socket, `voice:${member.room}`, muted ? 'mic-off' : 'mic-on')
  })

  socket.on('voice:ptt', ({ open } = {}) => {
    const member = voiceMembers.get(socket.id)
    if (!member) return
    socket.to(`voice:${member.room}`).emit('voice:cue', {
      kind: open ? 'radio-open' : 'radio-close',
      socketId: socket.id,
    })
  })

  socket.on('voice:signal', ({ to, data } = {}) => {
    if (!to || !data || !voiceMembers.has(socket.id) || !voiceMembers.has(to)) return
    io.to(to).emit('voice:signal', { from: socket.id, data })
  })

  socket.on('disconnect', () => {
    leaveVoiceRoom(socket)
  })
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Порт ${PORT} уже занят. Закройте старый процесс API и запустите снова.`)
    process.exit(1)
  }
  throw err
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`API and chat server started on http://localhost:${PORT} node=${process.version}`)
  if (process.platform === 'win32') {
    import('./ptt-helper.js')
      .then((mod) => mod.startPttHelperServer())
      .catch((err) => console.error('Фоновая рация:', err))
  }
})
