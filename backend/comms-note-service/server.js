const express = require('express');
const { Pool } = require('pg');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3002;
const SERVICE_NAME = 'comms-notes-service';

app.use(express.json());

const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'solaris_http_requests_total',
  help: 'Total de requisições HTTP recebidas pelo microsserviço',
  labelNames: ['service', 'method', 'route', 'status'],
  registers: [register]
});

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'solaris_db',
  user: process.env.DB_USER || 'solaris',
  password: process.env.DB_PASSWORD || 'solaris123'
});

function logJson(level, msg, extra = {}) {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: SERVICE_NAME,
    msg,
    ...extra
  }));
}

app.use((req, res, next) => {
  res.on('finish', () => {
    httpRequestsTotal.inc({
      service: SERVICE_NAME,
      method: req.method,
      route: req.path,
      status: res.statusCode
    });
    if (req.path !== '/health' && req.path !== '/metrics') {
      logJson('INFO', 'HTTP request completed', { method: req.method, path: req.path, status: res.statusCode });
    }
  });
  next();
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: SERVICE_NAME, db: 'connected' });
  } catch (err) {
    logJson('ERROR', 'Healthcheck failed', { error: err.message });
    res.status(500).json({ status: 'error', service: SERVICE_NAME });
  }
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Chat
app.get('/api/comms/chat', async (req, res) => {
  const result = await pool.query('SELECT * FROM mensagens_chat ORDER BY id ASC');
  res.json(result.rows);
});

app.post('/api/comms/chat', async (req, res) => {
  const { autor, conteudo } = req.body;
  const result = await pool.query(
    'INSERT INTO mensagens_chat (autor, conteudo) VALUES ($1, $2) RETURNING *',
    [autor || 'Você', conteudo]
  );
  res.status(201).json(result.rows[0]);
});

// E-mail
app.get('/api/comms/emails', async (req, res) => {
  const result = await pool.query('SELECT * FROM emails ORDER BY id DESC');
  res.json(result.rows);
});

app.post('/api/comms/emails', async (req, res) => {
  const { destinatario, assunto, corpo } = req.body;
  const result = await pool.query(
    'INSERT INTO emails (destinatario, assunto, corpo) VALUES ($1, $2, $3) RETURNING *',
    [destinatario, assunto, corpo]
  );
  res.status(201).json(result.rows[0]);
});

// Notebook
app.get('/api/notes', async (req, res) => {
  const result = await pool.query('SELECT * FROM notas ORDER BY id DESC LIMIT 1');
  res.json(result.rows[0] || { titulo: 'Notas da Arquitetura Solaris', conteudo: '' });
});

app.put('/api/notes', async (req, res) => {
  const { titulo, conteudo } = req.body;
  const existing = await pool.query('SELECT id FROM notas LIMIT 1');
  if (existing.rows.length > 0) {
    const updated = await pool.query(
      'UPDATE notas SET titulo = $1, conteudo = $2, atualizado_em = NOW() WHERE id = $3 RETURNING *',
      [titulo, conteudo, existing.rows[0].id]
    );
    return res.json(updated.rows[0]);
  }
  const inserted = await pool.query(
    'INSERT INTO notas (titulo, conteudo) VALUES ($1, $2) RETURNING *',
    [titulo, conteudo]
  );
  res.status(201).json(inserted.rows[0]);
});

app.listen(PORT, () => {
  logJson('INFO', `Service listening on port ${PORT}`);
});