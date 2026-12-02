-- ============================================================================
-- SOLARIS DATABASE SCHEMA & SEED (PostgreSQL 16)
-- ============================================================================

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

-- 4 graus crescentes de importância: Hobby -> Baixa -> Média -> Alta (com suporte a Crítica como urgência máxima)
CREATE TABLE IF NOT EXISTS projetos (
  id SERIAL PRIMARY KEY,
  usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
  nome VARCHAR(160) NOT NULL,
  descricao TEXT,
  importancia VARCHAR(20) NOT NULL DEFAULT 'Média'
    CHECK (importancia IN ('Hobby', 'Baixa', 'Média', 'Alta', 'Crítica')),
  data_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
  prazo VARCHAR(30) NOT NULL,
  tempo_disposto_horas NUMERIC(6,2) NOT NULL DEFAULT 20.00,
  imagem_url TEXT,
  percentual_concluido INT NOT NULL DEFAULT 0 CHECK (percentual_concluido >= 0 AND percentual_concluido <= 100),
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

-- Tarefas de cada projeto (data de início, prazo, tempo gasto, descrição opcional)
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

-- Agenda de cada usuário: tarefas dos projetos + reuniões, repouso e outras atividades
CREATE TABLE IF NOT EXISTS calendario_slots (
  id SERIAL PRIMARY KEY,
  usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
  projeto_id INT REFERENCES projetos(id) ON DELETE SET NULL,
  tarefa_id INT REFERENCES tarefas(id) ON DELETE SET NULL,
  titulo VARCHAR(160),
  dia VARCHAR(15) NOT NULL,
  hora VARCHAR(10) NOT NULL,
  tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('tarefa', 'projeto-b', 'reuniao', 'descanso', 'repouso', 'outro')),
  criado_em TIMESTAMP DEFAULT NOW()
);

ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;
ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS projeto_id INT REFERENCES projetos(id) ON DELETE SET NULL;
ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS tarefa_id INT REFERENCES tarefas(id) ON DELETE SET NULL;
ALTER TABLE calendario_slots ADD COLUMN IF NOT EXISTS titulo VARCHAR(160);

CREATE TABLE IF NOT EXISTS estatisticas_tempo (
  id SERIAL PRIMARY KEY,
  usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
  periodo VARCHAR(10) NOT NULL CHECK (periodo IN ('semana', 'hoje')),
  categoria VARCHAR(60) NOT NULL,
  horas NUMERIC(5,2) NOT NULL
);

ALTER TABLE estatisticas_tempo ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE;

-- Mensagens e Sketchbooks por usuário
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

-- ============================================================================
-- SEED: Usuário Jaci Moura Neto + 4 Projetos solicitados
-- Senha padrão de acesso inicial: solaris123
-- ============================================================================
INSERT INTO usuarios (nome, email, senha_hash, avatar_url)
VALUES (
  'Jaci Moura Neto',
  'jaci@solaris.io',
  'a1b2c3d4e5f60718293a4b5c6d7e8f90:1c0956be968062593dd1631659874c7cf8647b4929d0e5606b92a38735c1d698b02a66a3288ab33712562f8c81fa75a37ba0e6cfecb110345c430f2b7918180d',
  ''
)
ON CONFLICT (email) DO UPDATE SET nome = EXCLUDED.nome;

-- Projetos do Jaci Moura Neto
INSERT INTO projetos (usuario_id, nome, descricao, importancia, data_inicio, prazo, tempo_disposto_horas, imagem_url, percentual_concluido, tarefas_concluidas, tarefas_total)
SELECT u.id, p.nome, p.descricao, p.importancia, p.data_inicio, p.prazo, p.tempo_disposto_horas, p.imagem_url, p.percentual_concluido, p.tarefas_concluidas, p.tarefas_total
FROM usuarios u
CROSS JOIN (
  VALUES
    (
      'Arquitetura em Nuvem (App em Microserviços)',
      'Entrega crítica da aplicação distribuída em microsserviços conteinerizados, API Gateway e observabilidade.',
      'Crítica',
      CURRENT_DATE - INTERVAL '14 days',
      '05/12',
      64.00,
      'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=900&q=80',
      82,
      9,
      11
    ),
    (
      'Frontend Companhia de Energia Solar',
      'Entrega de página web responsiva de alta urgência para companhia de energia solar com simulação fotovoltaica.',
      'Alta',
      CURRENT_DATE - INTERVAL '9 days',
      '09/12',
      42.00,
      'https://images.unsplash.com/photo-1509391366360-2e959784a276?auto=format&fit=crop&w=900&q=80',
      65,
      13,
      20
    ),
    (
      'Análise de Cibersegurança de Aplicação Web',
      'Auditoria de vulnerabilidades OWASP, controle de sessão, cabeçalhos HTTP e testes de penetração.',
      'Média',
      CURRENT_DATE - INTERVAL '6 days',
      '16/12',
      30.00,
      'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?auto=format&fit=crop&w=900&q=80',
      40,
      4,
      10
    ),
    (
      'Programar Robô de Arduino',
      'Projeto hobby de robótica embarcada com sensores ultrassônicos, ponte H e navegação autônoma.',
      'Hobby',
      CURRENT_DATE - INTERVAL '20 days',
      '28/12',
      18.00,
      'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=900&q=80',
      25,
      2,
      8
    )
) AS p(nome, descricao, importancia, data_inicio, prazo, tempo_disposto_horas, imagem_url, percentual_concluido, tarefas_concluidas, tarefas_total)
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM projetos pr WHERE pr.usuario_id = u.id AND pr.nome = p.nome);

-- Tarefas iniciais dos projetos do Jaci Moura Neto
INSERT INTO tarefas (projeto_id, usuario_id, titulo, descricao, data_inicio, prazo, tempo_gasto_horas, concluida)
SELECT pr.id, u.id, t.titulo, t.descricao, t.data_inicio, t.prazo, t.tempo_gasto_horas, t.concluida
FROM usuarios u
JOIN projetos pr ON pr.usuario_id = u.id
JOIN (
  VALUES
    ('Arquitetura em Nuvem (App em Microserviços)', 'Orquestrar containers e rede Docker', 'Configurar API Gateway, PostgreSQL e healthchecks dinâmicos.', CURRENT_DATE - INTERVAL '10 days', CURRENT_DATE + INTERVAL '2 days', 14.5, TRUE),
    ('Arquitetura em Nuvem (App em Microserviços)', 'Validar métricas Prometheus e Grafana', 'Exportar latência HTTP e contadores de requisições.', CURRENT_DATE - INTERVAL '4 days', CURRENT_DATE + INTERVAL '3 days', 8.0, FALSE),
    ('Frontend Companhia de Energia Solar', 'Seção Hero e calculadora de economia solar', 'Implementar simulador de kWh e painéis fotovoltaicos.', CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE + INTERVAL '5 days', 11.0, TRUE),
    ('Análise de Cibersegurança de Aplicação Web', 'Mapear superfície de ataque e autenticação', 'Verificar hash scrypt, sanitização de entradas e CORS.', CURRENT_DATE - INTERVAL '3 days', CURRENT_DATE + INTERVAL '10 days', 6.5, FALSE),
    ('Programar Robô de Arduino', 'Calibrar sensores HC-SR04 e motores DC', 'Ajustar desvio de obstáculos e controle PWM.', CURRENT_DATE - INTERVAL '12 days', CURRENT_DATE + INTERVAL '20 days', 4.5, FALSE)
) AS t(proj_nome, titulo, descricao, data_inicio, prazo, tempo_gasto_horas, concluida)
  ON pr.nome = t.proj_nome
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM tarefas tf WHERE tf.projeto_id = pr.id AND tf.titulo = t.titulo);

-- Agenda semanal inicial de Jaci Moura Neto (tarefas + reuniões + repouso)
INSERT INTO calendario_slots (usuario_id, projeto_id, titulo, dia, hora, tipo)
SELECT u.id, pr.id, s.titulo, s.dia, s.hora, s.tipo
FROM usuarios u
LEFT JOIN projetos pr ON pr.usuario_id = u.id AND pr.nome = s.proj_nome
CROSS JOIN (
  VALUES
    ('Arquitetura em Nuvem (App em Microserviços)', 'Sprint Microserviços', 'Seg', '09:00', 'tarefa'),
    (NULL, 'Daily & Alinhamento Cloud', 'Seg', '11:00', 'reuniao'),
    (NULL, 'Repouso / Pausa Cognitiva', 'Seg', '16:00', 'repouso'),
    ('Frontend Companhia de Energia Solar', 'UI Energia Solar', 'Ter', '09:00', 'tarefa'),
    ('Análise de Cibersegurança de Aplicação Web', 'Auditoria OWASP', 'Qua', '14:00', 'tarefa'),
    (NULL, 'Reunião de Revisão', 'Qui', '11:00', 'reuniao'),
    ('Programar Robô de Arduino', 'Bancada Robô Arduino', 'Sex', '14:00', 'tarefa'),
    (NULL, 'Repouso', 'Sex', '16:00', 'repouso')
) AS s(proj_nome, titulo, dia, hora, tipo)
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM calendario_slots cs WHERE cs.usuario_id = u.id);

INSERT INTO estatisticas_tempo (usuario_id, periodo, categoria, horas)
SELECT u.id, e.periodo, e.categoria, e.horas
FROM usuarios u
CROSS JOIN (
  VALUES
    ('semana', 'Microserviços Cloud', 16.5),
    ('semana', 'Frontend Energia Solar', 11.0),
    ('semana', 'Cibersegurança Web', 6.5),
    ('semana', 'Robô Arduino (Hobby)', 4.5),
    ('semana', 'Reuniões & Repouso', 7.0),
    ('hoje', 'Microserviços Cloud', 3.5),
    ('hoje', 'Frontend Energia Solar', 2.0),
    ('hoje', 'Cibersegurança Web', 1.0),
    ('hoje', 'Reuniões & Repouso', 1.5)
) AS e(periodo, categoria, horas)
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM estatisticas_tempo et WHERE et.usuario_id = u.id);

INSERT INTO mensagens_chat (usuario_id, autor, conteudo)
SELECT u.id, 'Jaci Moura Neto', 'Arquitetura em nuvem e telemetria dos projetos sincronizadas com o núcleo Solaris.'
FROM usuarios u
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM mensagens_chat);

INSERT INTO notas (usuario_id, titulo, conteudo)
SELECT u.id, 'Caderno Técnico — Jaci Moura Neto', '- Arquitetura em Nuvem: validar failover e métricas
- Energia Solar: finalizar carrossel de simuladores
- Cibersegurança: revisar headers e autenticação
- Robô Arduino: testar leitura ultrassônica'
FROM usuarios u
WHERE u.email = 'jaci@solaris.io'
  AND NOT EXISTS (SELECT 1 FROM notas WHERE usuario_id = u.id);
