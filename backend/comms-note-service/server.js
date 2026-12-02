const express = require('express');
const { Pool } = require('pg');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3002;
const SERVICE_NAME = 'comms-notes-service';

app.use(express.json({ limit: '10mb' }));

const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'solaris_http_requests_total',
  help: 'Total de requisições HTTP recebidas pelo microsserviço',
  labelNames: ['service', 'method', 'route', 'status'],
  registers: [register]
});

const httpRequestDuration = new client.Histogram({
  name: 'solaris_http_request_duration_seconds',
  help: 'Duração das requisições HTTP em segundos',
  labelNames: ['service', 'method', 'route'],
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

async function resolveUserId(req) {
  const raw = req.query.user_id || req.headers['x-user-id'] || (req.body && req.body.usuario_id);
  if (raw && !Number.isNaN(Number(raw))) return Number(raw);
  const jaci = await pool.query("SELECT id FROM usuarios WHERE email = 'jaci@solaris.io' LIMIT 1");
  if (jaci.rows.length > 0) return jaci.rows[0].id;
  const first = await pool.query('SELECT id FROM usuarios ORDER BY id ASC LIMIT 1');
  return first.rows.length > 0 ? first.rows[0].id : null;
}

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-User-Id');
  if (req.method === 'OPTIONS') return res.sendStatus(204);

  const end = httpRequestDuration.startTimer({
    service: SERVICE_NAME,
    method: req.method,
    route: req.path
  });

  res.on('finish', () => {
    end();
    httpRequestsTotal.inc({
      service: SERVICE_NAME,
      method: req.method,
      route: req.path,
      status: res.statusCode
    });
    if (req.path !== '/health' && req.path !== '/metrics') {
      logJson('INFO', 'HTTP request completed', {
        method: req.method,
        path: req.path,
        status: res.statusCode
      });
    }
  });

  next();
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: SERVICE_NAME, db: 'connected', message: 'Núcleo de comunicações ativo.' });
  } catch (err) {
    logJson('ERROR', 'Healthcheck failed', { error: err.message });
    res.status(500).json({ status: 'error', service: SERVICE_NAME, error: 'Falha ao sincronizar comunicações com a Solaris Corp.' });
  }
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Chat da equipe
app.get('/api/comms/chat', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, usuario_id, autor, conteudo, criado_em FROM mensagens_chat ORDER BY id ASC'
    );
    res.json(result.rows);
  } catch (err) {
    logJson('ERROR', 'Failed to list chat messages', { error: err.message });
    res.status(500).json({ error: 'Erro ao carregar mensagens do chat.' });
  }
});

app.post('/api/comms/chat', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const { autor, conteudo } = req.body || {};
    if (!conteudo || !String(conteudo).trim()) {
      return res.status(400).json({ error: 'Conteúdo da mensagem é obrigatório.' });
    }

    const autorFinal = (autor && String(autor).trim()) || 'Jaci Moura Neto';
    const inserted = await pool.query(
      'INSERT INTO mensagens_chat (usuario_id, autor, conteudo) VALUES ($1, $2, $3) RETURNING id, usuario_id, autor, conteudo, criado_em',
      [userId, autorFinal, String(conteudo).trim()]
    );
    res.status(201).json({ ...inserted.rows[0], message: 'Mensagem transmitida na frequência Solaris.' });
  } catch (err) {
    logJson('ERROR', 'Failed to send chat message', { error: err.message });
    res.status(500).json({ error: 'Erro ao enviar mensagem.' });
  }
});

// E-mails / Despachos por usuário
app.get('/api/comms/emails', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const result = userId
      ? await pool.query('SELECT id, usuario_id, destinatario, assunto, corpo, criado_em FROM emails WHERE usuario_id = $1 OR usuario_id IS NULL ORDER BY id DESC', [userId])
      : await pool.query('SELECT id, usuario_id, destinatario, assunto, corpo, criado_em FROM emails ORDER BY id DESC');
    res.json(result.rows);
  } catch (err) {
    logJson('ERROR', 'Failed to list emails', { error: err.message });
    res.status(500).json({ error: 'Erro ao carregar e-mails.' });
  }
});

app.post('/api/comms/emails', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const { destinatario, assunto, corpo } = req.body || {};
    if (!destinatario || !assunto || !corpo) {
      return res.status(400).json({ error: 'Destinatário, assunto e corpo são obrigatórios.' });
    }

    const inserted = await pool.query(
      `INSERT INTO emails (usuario_id, destinatario, assunto, corpo)
       VALUES ($1, $2, $3, $4) RETURNING id, usuario_id, destinatario, assunto, corpo, criado_em`,
      [userId, String(destinatario).trim(), String(assunto).trim(), String(corpo).trim()]
    );
    res.status(201).json({ ...inserted.rows[0], message: 'Despacho registrado no núcleo Solaris.' });
  } catch (err) {
    logJson('ERROR', 'Failed to send email', { error: err.message });
    res.status(500).json({ error: 'Erro ao registrar e-mail.' });
  }
});

// Notebook / Sketchbook por usuário
app.get('/api/notes', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const result = userId
      ? await pool.query('SELECT id, usuario_id, titulo, conteudo, sketch_data, atualizado_em FROM notas WHERE usuario_id = $1 ORDER BY id ASC LIMIT 1', [userId])
      : await pool.query('SELECT id, usuario_id, titulo, conteudo, sketch_data, atualizado_em FROM notas ORDER BY id ASC LIMIT 1');

    if (result.rows.length === 0) {
      return res.json({
        titulo: 'Diário Técnico Solaris',
        conteudo: '',
        sketch_data: null,
        message: 'Sincronizado com o núcleo Solaris.'
      });
    }
    res.json({ ...result.rows[0], message: 'Sincronizado com o núcleo Solaris.' });
  } catch (err) {
    logJson('ERROR', 'Failed to load note', { error: err.message });
    res.status(500).json({ error: 'Falha ao carregar notebook do núcleo Solaris.' });
  }
});

app.put('/api/notes', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const { titulo, conteudo, sketch_data } = req.body || {};
    const tituloFinal = String(titulo ?? '').trim() || 'Sem título';
    const conteudoFinal = String(conteudo ?? '');

    const existente = userId
      ? await pool.query('SELECT id FROM notas WHERE usuario_id = $1 ORDER BY id ASC LIMIT 1', [userId])
      : await pool.query('SELECT id FROM notas ORDER BY id ASC LIMIT 1');

    if (existente.rows.length > 0) {
      const updated = await pool.query(
        `UPDATE notas
         SET titulo = $1,
             conteudo = $2,
             sketch_data = COALESCE($3, sketch_data),
             atualizado_em = NOW()
         WHERE id = $4
         RETURNING id, usuario_id, titulo, conteudo, sketch_data, atualizado_em`,
        [tituloFinal, conteudoFinal, sketch_data !== undefined ? sketch_data : null, existente.rows[0].id]
      );
      return res.json({ ...updated.rows[0], message: 'Registro e sketchbook gravados no núcleo Solaris.' });
    }

    const inserted = await pool.query(
      `INSERT INTO notas (usuario_id, titulo, conteudo, sketch_data)
       VALUES ($1, $2, $3, $4)
       RETURNING id, usuario_id, titulo, conteudo, sketch_data, atualizado_em`,
      [userId, tituloFinal, conteudoFinal, sketch_data || null]
    );
    res.json({ ...inserted.rows[0], message: 'Registro e sketchbook gravados no núcleo Solaris.' });
  } catch (err) {
    logJson('ERROR', 'Failed to save note', { error: err.message });
    res.status(500).json({ error: 'Falha ao gravar notebook no núcleo Solaris.' });
  }
});

app.listen(PORT, () => {
  logJson('INFO', `Service listening on port ${PORT}`);
});
