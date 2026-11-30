const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3001;
const SERVICE_NAME = 'time-analytics-service';

app.use(express.json({ limit: '5mb' }));

// Métricas Prometheus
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

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verificarSenha(senha, armazenado) {
  if (!armazenado || !armazenado.includes(':')) return false;
  const [salt, hashOriginal] = armazenado.split(':');
  const hashTeste = crypto.scryptSync(senha, salt, 64).toString('hex');
  return crypto.timingSafeEqual(
    Buffer.from(hashOriginal, 'hex'),
    Buffer.from(hashTeste, 'hex')
  );
}

app.use((req, res, next) => {
  const end = httpRequestDuration.startTimer({ service: SERVICE_NAME, method: req.method, route: req.path });
  res.on('finish', () => {
    end();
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

// Autenticação: Cadastro e Login
app.post('/api/auth/register', async (req, res) => {
  try {
    const { nome, email, senha } = req.body || {};
    if (!nome || !email || !senha || senha.length < 8) {
      return res.status(400).json({ error: 'Nome, email e senha (mínimo 8 caracteres) são obrigatórios' });
    }

    const emailNorm = email.trim().toLowerCase();
    const existente = await pool.query('SELECT id FROM usuarios WHERE email = $1', [emailNorm]);
    if (existente.rows.length > 0) {
      return res.status(409).json({ error: 'Este email já está cadastrado' });
    }

    const senhaHash = hashSenha(senha);
    const created = await pool.query(
      'INSERT INTO usuarios (nome, email, senha_hash) VALUES ($1, $2, $3) RETURNING id, nome, email, avatar_url',
      [nome.trim(), emailNorm, senhaHash]
    );
    res.status(201).json({ usuario: created.rows[0] });
  } catch (err) {
    logJson('ERROR', 'Register failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, senha } = req.body || {};
    if (!email || !senha) {
      return res.status(400).json({ error: 'Email e senha são obrigatórios' });
    }

    const emailNorm = email.trim().toLowerCase();
    const found = await pool.query(
      'SELECT id, nome, email, avatar_url, senha_hash FROM usuarios WHERE email = $1 LIMIT 1',
      [emailNorm]
    );

    if (found.rows.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    const user = found.rows[0];
    if (user.senha_hash && !verificarSenha(senha, user.senha_hash)) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    const { senha_hash, ...usuarioSeguro } = user;
    res.json({ usuario: usuarioSeguro });
  } catch (err) {
    logJson('ERROR', 'Login failed', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

// Página Inicial: Usuário e 3 anéis
app.get('/api/overview', async (req, res) => {
  const userRes = await pool.query('SELECT id, nome, email, avatar_url FROM usuarios ORDER BY id ASC LIMIT 1');
  const ringsRes = await pool.query('SELECT proj_a, proj_b, proj_c FROM aneis_progresso ORDER BY id ASC LIMIT 1');
  res.json({
    usuario: userRes.rows[0] || { nome: 'Usuário Solaris' },
    aneis: ringsRes.rows[0] || { proj_a: 0, proj_b: 0, proj_c: 0 }
  });
});

app.put('/api/overview/user', async (req, res) => {
  const { id, nome, email, avatar_url } = req.body;
  const targetQuery = id
    ? 'UPDATE usuarios SET nome = COALESCE($1, nome), email = COALESCE($2, email), avatar_url = COALESCE($3, avatar_url) WHERE id = $4 RETURNING id, nome, email, avatar_url'
    : 'UPDATE usuarios SET nome = COALESCE($1, nome), email = COALESCE($2, email), avatar_url = COALESCE($3, avatar_url) WHERE id = (SELECT id FROM usuarios ORDER BY id ASC LIMIT 1) RETURNING id, nome, email, avatar_url';
  const params = id
    ? [nome || null, email || null, avatar_url || null, id]
    : [nome || null, email || null, avatar_url || null];
  const result = await pool.query(targetQuery, params);
  res.json(result.rows[0]);
});

// Calendário: até 3 atividades por dia/hora
app.get('/api/calendar', async (req, res) => {
  const result = await pool.query('SELECT id, dia, hora, tipo FROM calendario_slots ORDER BY id ASC');
  res.json(result.rows);
});

app.post('/api/calendar', async (req, res) => {
  const { dia, hora, tipo } = req.body;
  if (!['projeto-b', 'reuniao', 'descanso'].includes(tipo)) {
    return res.status(400).json({ error: 'Tipo de atividade inválido' });
  }

  const existentes = await pool.query(
    'SELECT id FROM calendario_slots WHERE dia = $1 AND hora = $2 ORDER BY id ASC',
    [dia, hora]
  );

  if (existentes.rows.length >= 3) {
    await pool.query('DELETE FROM calendario_slots WHERE id = $1', [existentes.rows[0].id]);
  }

  const inserted = await pool.query(
    'INSERT INTO calendario_slots (dia, hora, tipo) VALUES ($1, $2, $3) RETURNING *',
    [dia, hora, tipo]
  );
  res.status(201).json(inserted.rows[0]);
});

app.delete('/api/calendar/:id', async (req, res) => {
  await pool.query('DELETE FROM calendario_slots WHERE id = $1', [req.params.id]);
  res.status(204).send();
});

// Estatísticas de Tempo
app.get('/api/stats/time', async (req, res) => {
  const periodo = req.query.periodo === 'hoje' ? 'hoje' : 'semana';
  const result = await pool.query(
    'SELECT categoria, horas::float AS horas FROM estatisticas_tempo WHERE periodo = $1 ORDER BY id ASC',
    [periodo]
  );
  res.json({ periodo, itens: result.rows });
});

// Estatísticas de Projetos
app.get('/api/stats/projects', async (req, res) => {
  const { importancia } = req.query;
  const query = importancia && importancia !== 'todas'
    ? 'SELECT * FROM projetos WHERE importancia = $1 ORDER BY id ASC'
    : 'SELECT * FROM projetos ORDER BY id ASC';
  const params = importancia && importancia !== 'todas' ? [importancia] : [];
  const result = await pool.query(query, params);
  res.json(result.rows);
});

app.post('/api/stats/projects', async (req, res) => {
  const { nome, importancia, prazo, tarefas_concluidas, tarefas_total } = req.body;
  if (!nome || !prazo) {
    return res.status(400).json({ error: 'Nome e prazo são obrigatórios' });
  }
  const imp = ['Crítica', 'Alta', 'Média'].includes(importancia) ? importancia : 'Média';
  const total = Math.max(1, Number(tarefas_total) || 10);
  const concluidas = Math.min(total, Math.max(0, Number(tarefas_concluidas) || 0));

  const inserted = await pool.query(
    `INSERT INTO projetos (nome, importancia, prazo, tarefas_concluidas, tarefas_total)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [nome.trim(), imp, prazo.trim(), concluidas, total]
  );
  res.status(201).json(inserted.rows[0]);
});

app.post('/api/stats/projects/:id/increment-task', async (req, res) => {
  const result = await pool.query(
    `UPDATE projetos
     SET tarefas_concluidas = LEAST(tarefas_total, tarefas_concluidas + 1)
     WHERE id = $1 RETURNING *`,
    [req.params.id]
  );
  res.json(result.rows[0]);
});

app.listen(PORT, () => {
  logJson('INFO', `Service listening on port ${PORT}`);
});