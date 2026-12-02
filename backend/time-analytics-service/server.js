const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3001;
const SERVICE_NAME = 'time-analytics-service';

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

async function resolveUserId(req) {
  const raw = req.query.user_id || req.headers['x-user-id'] || (req.body && req.body.usuario_id);
  if (raw && !Number.isNaN(Number(raw))) {
    return Number(raw);
  }
  const jaci = await pool.query("SELECT id FROM usuarios WHERE email = 'jaci@solaris.io' LIMIT 1");
  if (jaci.rows.length > 0) return jaci.rows[0].id;
  const first = await pool.query('SELECT id FROM usuarios ORDER BY id ASC LIMIT 1');
  return first.rows.length > 0 ? first.rows[0].id : null;
}

const PESO_IMPORTANCIA = {
  'Crítica': 1,
  'Alta': 2,
  'Média': 3,
  'Baixa': 4,
  'Hobby': 5
};

function parsePrazoScore(prazoStr) {
  const partes = String(prazoStr || '').split('/');
  if (partes.length >= 2) {
    const dia = Number(partes[0]) || 99;
    const mes = Number(partes[1]) || 99;
    return mes * 100 + dia;
  }
  return 9999;
}

function ordenarUrgentes(projetos) {
  return [...projetos].sort((a, b) => {
    const pA = PESO_IMPORTANCIA[a.importancia] ?? 9;
    const pB = PESO_IMPORTANCIA[b.importancia] ?? 9;
    if (pA !== pB) return pA - pB;
    const dA = parsePrazoScore(a.prazo);
    const dB = parsePrazoScore(b.prazo);
    if (dA !== dB) return dA - dB;
    return a.id - b.id;
  });
}

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-User-Id');
  if (req.method === 'OPTIONS') return res.sendStatus(204);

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
    res.status(500).json({ status: 'error', service: SERVICE_NAME, error: 'Falha ao sincronizar telemetria com a Solaris Corp.' });
  }
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// ============================================================================
// AUTENTICAÇÃO (Cadastro com email, senha e foto + Login)
// ============================================================================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { nome, email, senha, avatar_url, foto } = req.body || {};
    if (!email || !senha || String(senha).length < 8) {
      return res.status(400).json({
        error: 'Email e senha (mínimo 8 caracteres) são obrigatórios para registrar operador.'
      });
    }

    const emailNorm = String(email).trim().toLowerCase();
    const nomeFinal = (nome && String(nome).trim()) || emailNorm.split('@')[0];
    const fotoFinal = avatar_url || foto || null;

    const existente = await pool.query('SELECT id FROM usuarios WHERE email = $1', [emailNorm]);
    if (existente.rows.length > 0) {
      return res.status(409).json({ error: 'Este email já está vinculado à Solaris Corp.' });
    }

    const senhaHash = hashSenha(String(senha));
    const created = await pool.query(
      `INSERT INTO usuarios (nome, email, senha_hash, avatar_url)
       VALUES ($1, $2, $3, $4)
       RETURNING id, nome, email, avatar_url`,
      [nomeFinal, emailNorm, senhaHash, fotoFinal]
    );

    const usuario = created.rows[0];

    await pool.query(
      `INSERT INTO estatisticas_tempo (usuario_id, periodo, categoria, horas)
       VALUES
         ($1, 'semana', 'Projetos Ativos', 0),
         ($1, 'semana', 'Reuniões & Alinhamento', 0),
         ($1, 'semana', 'Repouso & Pausa', 0),
         ($1, 'hoje', 'Projetos Ativos', 0),
         ($1, 'hoje', 'Reuniões & Alinhamento', 0)`,
      [usuario.id]
    );

    await pool.query(
      `INSERT INTO notas (usuario_id, titulo, conteudo)
       VALUES ($1, $2, $3)`,
      [
        usuario.id,
        `Caderno Técnico — ${usuario.nome}`,
        '- Bem-vindo ao núcleo Solaris. Registre aqui suas anotações e diagramas orbitais.'
      ]
    );

    res.status(201).json({
      usuario,
      message: 'Sua conta foi registrada e sua bio-assinatura foi vinculada aos coletores da Solaris Corp.'
    });
  } catch (err) {
    logJson('ERROR', 'Register failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao registrar operador no núcleo Solaris.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, senha } = req.body || {};
    if (!email || !senha) {
      return res.status(400).json({ error: 'Email e senha são obrigatórios.' });
    }

    const emailNorm = String(email).trim().toLowerCase();
    const found = await pool.query(
      'SELECT id, nome, email, avatar_url, senha_hash FROM usuarios WHERE email = $1 LIMIT 1',
      [emailNorm]
    );

    if (found.rows.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas. Confira email e senha.' });
    }

    const user = found.rows[0];
    if (user.senha_hash && !verificarSenha(String(senha), user.senha_hash)) {
      return res.status(401).json({ error: 'Credenciais inválidas. Confira email e senha.' });
    }

    const { senha_hash, ...usuarioSeguro } = user;
    res.json({
      usuario: usuarioSeguro,
      message: 'Credenciais verificadas. Seu terminal está pronto para sincronizar com o painel Solaris.'
    });
  } catch (err) {
    logJson('ERROR', 'Login failed', { error: err.message });
    res.status(500).json({ error: 'Falha de comunicação com o núcleo Solaris.' });
  }
});

// ============================================================================
// PAINEL PRINCIPAL (Usuário + Top 3 projetos mais urgentes + mensagens do servidor)
// ============================================================================
app.get('/api/overview', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const userRes = userId
      ? await pool.query('SELECT id, nome, email, avatar_url FROM usuarios WHERE id = $1', [userId])
      : { rows: [] };

    const usuario = userRes.rows[0] || { id: null, nome: 'Jaci Moura Neto', email: 'jaci@solaris.io', avatar_url: '' };

    const projRes = usuario.id
      ? await pool.query('SELECT * FROM projetos WHERE usuario_id = $1 ORDER BY id ASC', [usuario.id])
      : await pool.query('SELECT * FROM projetos ORDER BY id ASC');

    const urgentes = ordenarUrgentes(projRes.rows).slice(0, 3);
    const statusMessage = urgentes.length > 0
      ? `Diretiva prioritária: ${urgentes[0].nome} (${urgentes[0].importancia} • janela ${urgentes[0].prazo} • ${urgentes[0].percentual_concluido}%)`
      : 'Nenhuma diretiva ativa registrada no núcleo de dados.';

    res.json({
      usuario,
      top3: urgentes,
      message: statusMessage
    });
  } catch (err) {
    logJson('ERROR', 'Overview failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao sincronizar telemetria com a Solaris Corp.' });
  }
});

app.put('/api/overview/user', async (req, res) => {
  try {
    const { id, nome, email, avatar_url } = req.body || {};
    const targetId = id || (await resolveUserId(req));
    if (!targetId) return res.status(404).json({ error: 'Operador não localizado.' });

    const result = await pool.query(
      `UPDATE usuarios
       SET nome = COALESCE($1, nome),
           email = COALESCE($2, email),
           avatar_url = COALESCE($3, avatar_url)
       WHERE id = $4
       RETURNING id, nome, email, avatar_url`,
      [nome || null, email || null, avatar_url !== undefined ? avatar_url : null, targetId]
    );
    res.json({
      usuario: result.rows[0],
      message: 'Identificação do operador atualizada no núcleo Solaris.'
    });
  } catch (err) {
    logJson('ERROR', 'Update user failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao atualizar perfil no núcleo Solaris.' });
  }
});

// ============================================================================
// PROJETOS & TAREFAS (com data_inicio, tempo_disposto, tempo_gasto, imagem_url)
// ============================================================================
app.get('/api/stats/projects', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const { importancia } = req.query;

    const conditions = [];
    const params = [];
    if (userId) {
      params.push(userId);
      conditions.push(`p.usuario_id = $${params.length}`);
    }
    if (importancia && importancia !== 'todas') {
      params.push(importancia);
      conditions.push(`p.importancia = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const projRes = await pool.query(
      `SELECT p.*,
              COALESCE(
                (SELECT json_agg(t ORDER BY t.id ASC) FROM tarefas t WHERE t.projeto_id = p.id),
                '[]'::json
              ) AS tarefas
       FROM projetos p
       ${where}
       ORDER BY p.id ASC`,
      params
    );

    res.json(projRes.rows);
  } catch (err) {
    logJson('ERROR', 'List projects failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao carregar projetos do núcleo Solaris.' });
  }
});

app.post('/api/stats/projects', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const {
      nome,
      descricao,
      importancia,
      data_inicio,
      prazo,
      tempo_disposto_horas,
      imagem_url,
      percentual_concluido,
      tarefas_concluidas,
      tarefas_total
    } = req.body || {};

    if (!nome || !prazo) {
      return res.status(400).json({ error: 'Nome e prazo de entrega são obrigatórios.' });
    }

    const impValida = ['Hobby', 'Baixa', 'Média', 'Alta', 'Crítica'].includes(importancia)
      ? importancia
      : 'Média';
    const total = Math.max(1, Number(tarefas_total) || 10);
    const concluidas = Math.min(total, Math.max(0, Number(tarefas_concluidas) || 0));
    const pct = percentual_concluido !== undefined && percentual_concluido !== ''
      ? Math.min(100, Math.max(0, Number(percentual_concluido) || 0))
      : Math.round((concluidas / total) * 100);

    const inserted = await pool.query(
      `INSERT INTO projetos (
         usuario_id, nome, descricao, importancia, data_inicio, prazo,
         tempo_disposto_horas, imagem_url, percentual_concluido, tarefas_concluidas, tarefas_total
       )
       VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        userId,
        String(nome).trim(),
        descricao ? String(descricao).trim() : null,
        impValida,
        data_inicio || null,
        String(prazo).trim(),
        Number(tempo_disposto_horas) || 20,
        imagem_url ? String(imagem_url).trim() : null,
        pct,
        concluidas,
        total
      ]
    );

    res.status(201).json({
      projeto: inserted.rows[0],
      message: `Projeto "${inserted.rows[0].nome}" registrado na matriz Solaris.`
    });
  } catch (err) {
    logJson('ERROR', 'Create project failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao registrar projeto no núcleo Solaris.' });
  }
});

app.post('/api/stats/projects/:id/tasks', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const projetoId = Number(req.params.id);
    const { titulo, descricao, data_inicio, prazo, tempo_gasto_horas, concluida } = req.body || {};

    if (!titulo || !String(titulo).trim()) {
      return res.status(400).json({ error: 'Título da tarefa é obrigatório.' });
    }

    const inserted = await pool.query(
      `INSERT INTO tarefas (projeto_id, usuario_id, titulo, descricao, data_inicio, prazo, tempo_gasto_horas, concluida)
       VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6::date, $7, $8)
       RETURNING *`,
      [
        projetoId,
        userId,
        String(titulo).trim(),
        descricao ? String(descricao).trim() : null,
        data_inicio || null,
        prazo || null,
        Number(tempo_gasto_horas) || 0,
        Boolean(concluida)
      ]
    );

    // Recalcula percentual do projeto com base nas tarefas se houver tarefas
    const stats = await pool.query(
      'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE concluida)::int AS done FROM tarefas WHERE projeto_id = $1',
      [projetoId]
    );
    if (stats.rows[0].total > 0) {
      const pct = Math.round((stats.rows[0].done / stats.rows[0].total) * 100);
      await pool.query(
        'UPDATE projetos SET tarefas_total = $1, tarefas_concluidas = $2, percentual_concluido = $3 WHERE id = $4',
        [stats.rows[0].total, stats.rows[0].done, pct, projetoId]
      );
    }

    res.status(201).json({
      tarefa: inserted.rows[0],
      message: 'Tarefa vinculada ao projeto no núcleo Solaris.'
    });
  } catch (err) {
    logJson('ERROR', 'Create task failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao registrar tarefa no núcleo Solaris.' });
  }
});

app.patch('/api/tasks/:id/toggle', async (req, res) => {
  try {
    const taskId = Number(req.params.id);
    const { tempo_gasto_horas } = req.body || {};
    const updated = await pool.query(
      `UPDATE tarefas
       SET concluida = NOT concluida,
           tempo_gasto_horas = COALESCE($1, tempo_gasto_horas)
       WHERE id = $2
       RETURNING *`,
      [tempo_gasto_horas !== undefined ? Number(tempo_gasto_horas) : null, taskId]
    );
    if (updated.rows.length === 0) return res.status(404).json({ error: 'Tarefa não encontrada.' });

    const projetoId = updated.rows[0].projeto_id;
    const stats = await pool.query(
      'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE concluida)::int AS done FROM tarefas WHERE projeto_id = $1',
      [projetoId]
    );
    if (stats.rows[0].total > 0) {
      const pct = Math.round((stats.rows[0].done / stats.rows[0].total) * 100);
      await pool.query(
        'UPDATE projetos SET tarefas_total = $1, tarefas_concluidas = $2, percentual_concluido = $3 WHERE id = $4',
        [stats.rows[0].total, stats.rows[0].done, pct, projetoId]
      );
    }

    res.json({ tarefa: updated.rows[0], message: 'Status da tarefa atualizado.' });
  } catch (err) {
    logJson('ERROR', 'Toggle task failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao atualizar tarefa.' });
  }
});

app.post('/api/stats/projects/:id/increment-task', async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE projetos
       SET tarefas_concluidas = LEAST(tarefas_total, tarefas_concluidas + 1),
           percentual_concluido = LEAST(100, ROUND(((LEAST(tarefas_total, tarefas_concluidas + 1))::numeric / GREATEST(1, tarefas_total)) * 100))
       WHERE id = $1
       RETURNING *`,
      [req.params.id]
    );
    const proj = result.rows[0];
    res.json({
      ...proj,
      message: proj
        ? `+1 etapa concluída em "${proj.nome}" gravada na matriz.`
        : 'Diretiva não localizada.'
    });
  } catch (err) {
    logJson('ERROR', 'Increment task failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao registrar etapa no núcleo Solaris.' });
  }
});

// ============================================================================
// AGENDA DO USUÁRIO (Tarefas de projetos + Reuniões + Repouso)
// ============================================================================
app.get('/api/calendar', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const result = userId
      ? await pool.query(
          `SELECT cs.id, cs.usuario_id, cs.projeto_id, cs.tarefa_id, cs.titulo, cs.dia, cs.hora, cs.tipo,
                  p.nome AS projeto_nome
           FROM calendario_slots cs
           LEFT JOIN projetos p ON p.id = cs.projeto_id
           WHERE cs.usuario_id = $1
           ORDER BY cs.id ASC`,
          [userId]
        )
      : await pool.query('SELECT * FROM calendario_slots ORDER BY id ASC');
    res.json(result.rows);
  } catch (err) {
    logJson('ERROR', 'Load calendar failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao carregar agenda do operador.' });
  }
});

app.post('/api/calendar', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const { dia, hora, tipo, titulo, projeto_id, tarefa_id } = req.body || {};
    const tiposValidos = ['tarefa', 'projeto-b', 'reuniao', 'descanso', 'repouso', 'outro'];
    if (!tiposValidos.includes(tipo)) {
      return res.status(400).json({ error: 'Tipo de atividade inválido na agenda.' });
    }

    const existentes = await pool.query(
      'SELECT id FROM calendario_slots WHERE usuario_id = $1 AND dia = $2 AND hora = $3 ORDER BY id ASC',
      [userId, dia, hora]
    );

    if (existentes.rows.length >= 3) {
      await pool.query('DELETE FROM calendario_slots WHERE id = $1', [existentes.rows[0].id]);
    }

    const inserted = await pool.query(
      `INSERT INTO calendario_slots (usuario_id, projeto_id, tarefa_id, titulo, dia, hora, tipo)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        userId,
        projeto_id ? Number(projeto_id) : null,
        tarefa_id ? Number(tarefa_id) : null,
        titulo ? String(titulo).trim() : null,
        dia,
        hora,
        tipo
      ]
    );
    res.status(201).json({
      slot: inserted.rows[0],
      message: 'Atividade alocada na agenda orbital.'
    });
  } catch (err) {
    logJson('ERROR', 'Create calendar slot failed', { error: err.message });
    res.status(500).json({ error: 'Falha ao gravar atividade na agenda.' });
  }
});

app.delete('/api/calendar/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM calendario_slots WHERE id = $1', [req.params.id]);
    res.status(204).send();
  } catch (err) {
    res.status(500).json({ error: 'Falha ao remover atividade da agenda.' });
  }
});

// ============================================================================
// ESTATÍSTICAS DE TEMPO
// ============================================================================
app.get('/api/stats/time', async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    const periodo = req.query.periodo === 'hoje' ? 'hoje' : 'semana';

    // Busca horas reais registradas nas tarefas por projeto do usuário
    const projHoras = userId
      ? await pool.query(
          `SELECT p.nome AS categoria,
                  COALESCE(SUM(t.tempo_gasto_horas), 0)::float AS horas
           FROM projetos p
           LEFT JOIN tarefas t ON t.projeto_id = p.id
           WHERE p.usuario_id = $1
           GROUP BY p.id, p.nome
           ORDER BY p.id ASC`,
          [userId]
        )
      : { rows: [] };

    const result = userId
      ? await pool.query(
          'SELECT categoria, horas::float AS horas FROM estatisticas_tempo WHERE usuario_id = $1 AND periodo = $2 ORDER BY id ASC',
          [userId, periodo]
        )
      : await pool.query(
          'SELECT categoria, horas::float AS horas FROM estatisticas_tempo WHERE periodo = $1 ORDER BY id ASC',
          [periodo]
        );

    let itens = result.rows;
    if (projHoras.rows.some((r) => r.horas > 0) && periodo === 'semana') {
      const extras = result.rows.filter((r) => /reuni|repouso|estudo/i.test(r.categoria));
      itens = [...projHoras.rows.filter((r) => r.horas > 0), ...extras];
    }

    res.json({ periodo, itens });
  } catch (err) {
    res.status(500).json({ error: 'Falha ao carregar telemetria de horas.' });
  }
});


async function ensureSchema() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS usuarios (
        id SERIAL PRIMARY KEY,
        nome VARCHAR(120) NOT NULL,
        email VARCHAR(160) UNIQUE NOT NULL,
        senha_hash TEXT,
        avatar_url TEXT,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS senha_hash TEXT;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW();

      CREATE TABLE IF NOT EXISTS projetos (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
        nome VARCHAR(160) NOT NULL,
        descricao TEXT,
        importancia VARCHAR(20) NOT NULL DEFAULT 'Média',
        data_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
        prazo VARCHAR(30) NOT NULL,
        tempo_disposto_horas NUMERIC(6,2) NOT NULL DEFAULT 20.00,
        imagem_url TEXT,
        percentual_concluido INT NOT NULL DEFAULT 0,
        tarefas_concluidas INT NOT NULL DEFAULT 0,
        tarefas_total INT NOT NULL DEFAULT 10,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS descricao TEXT;
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS data_inicio DATE NOT NULL DEFAULT CURRENT_DATE;
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS tempo_disposto_horas NUMERIC(6,2) NOT NULL DEFAULT 20.00;
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS imagem_url TEXT;
      ALTER TABLE projetos ADD COLUMN IF NOT EXISTS percentual_concluido INT NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS tarefas (
        id SERIAL PRIMARY KEY,
        projeto_id INT NOT NULL REFERENCES projetos(id) ON DELETE CASCADE,
        usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
        titulo VARCHAR(180) NOT NULL,
        descricao TEXT,
        data_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
        prazo DATE,
        tempo_gasto_horas NUMERIC(6,2) NOT NULL DEFAULT 0.00,
        concluida BOOLEAN NOT NULL DEFAULT FALSE,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS calendario_slots (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
        projeto_id INT REFERENCES projetos(id) ON DELETE SET NULL,
        tarefa_id INT REFERENCES tarefas(id) ON DELETE SET NULL,
        titulo VARCHAR(160),
        dia VARCHAR(15) NOT NULL,
        hora VARCHAR(10) NOT NULL,
        tipo VARCHAR(30) NOT NULL,
        criado_em TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;
      ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS projeto_id INT REFERENCES projetos(id) ON DELETE SET NULL;
      ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS tarefa_id INT REFERENCES tarefas(id) ON DELETE SET NULL;
      ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS titulo VARCHAR(160);

      CREATE TABLE IF NOT EXISTS estatisticas_tempo (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
        periodo VARCHAR(10) NOT NULL,
        categoria VARCHAR(60) NOT NULL,
        horas NUMERIC(5,2) NOT NULL
      );
      ALTER TABLE estatisticas_tempo ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;

      CREATE TABLE IF NOT EXISTS mensagens_chat (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
        autor VARCHAR(100) NOT NULL,
        conteudo TEXT NOT NULL,
        criado_em TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE mensagens_chat ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL;

      CREATE TABLE IF NOT EXISTS emails (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
        destinatario VARCHAR(160) NOT NULL,
        assunto VARCHAR(200) NOT NULL,
        corpo TEXT NOT NULL,
        criado_em TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE emails ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL;

      CREATE TABLE IF NOT EXISTS notas (
        id SERIAL PRIMARY KEY,
        usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
        titulo VARCHAR(160) NOT NULL,
        conteudo TEXT NOT NULL,
        sketch_data TEXT,
        atualizado_em TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE notas ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;
      ALTER TABLE notas ADD COLUMN IF NOT EXISTS sketch_data TEXT;
    `);
    logJson('INFO', 'Database schema verified');
  } catch (err) {
    logJson('ERROR', 'Schema verification failed', { error: err.message });
  }
}

ensureSchema();

app.listen(PORT, () => {
  logJson('INFO', `Service listening on port ${PORT}`);
});
