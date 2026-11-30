CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  email VARCHAR(160) UNIQUE NOT NULL,
  senha_hash TEXT,
  avatar_url TEXT
);

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS senha_hash TEXT;

CREATE TABLE IF NOT EXISTS aneis_progresso (
  id SERIAL PRIMARY KEY,
  usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
  proj_a INT NOT NULL DEFAULT 75,
  proj_b INT NOT NULL DEFAULT 40,
  proj_c INT NOT NULL DEFAULT 15
);

CREATE TABLE IF NOT EXISTS calendario_slots (
  id SERIAL PRIMARY KEY,
  dia VARCHAR(10) NOT NULL,
  hora VARCHAR(10) NOT NULL,
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('projeto-b', 'reuniao', 'descanso')),
  criado_em TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS estatisticas_tempo (
  id SERIAL PRIMARY KEY,
  periodo VARCHAR(10) NOT NULL CHECK (periodo IN ('semana', 'hoje')),
  categoria VARCHAR(40) NOT NULL,
  horas NUMERIC(5,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS projetos (
  id SERIAL PRIMARY KEY,
  nome VARCHAR(140) NOT NULL,
  importancia VARCHAR(20) NOT NULL CHECK (importancia IN ('Crítica', 'Alta', 'Média')),
  prazo VARCHAR(20) NOT NULL,
  tarefas_concluidas INT NOT NULL DEFAULT 0,
  tarefas_total INT NOT NULL DEFAULT 10
);

CREATE TABLE IF NOT EXISTS mensagens_chat (
  id SERIAL PRIMARY KEY,
  autor VARCHAR(100) NOT NULL,
  conteudo TEXT NOT NULL,
  criado_em TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS emails (
  id SERIAL PRIMARY KEY,
  destinatario VARCHAR(160) NOT NULL,
  assunto VARCHAR(200) NOT NULL,
  corpo TEXT NOT NULL,
  criado_em TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notas (
  id SERIAL PRIMARY KEY,
  titulo VARCHAR(160) NOT NULL,
  conteudo TEXT NOT NULL,
  atualizado_em TIMESTAMP DEFAULT NOW()
);

INSERT INTO usuarios (nome, email)
VALUES ('Camila Mendes', 'camila@solaris.io')
ON CONFLICT (email) DO NOTHING;

INSERT INTO aneis_progresso (usuario_id, proj_a, proj_b, proj_c)
SELECT id, 75, 40, 15 FROM usuarios WHERE email = 'camila@solaris.io'
ON CONFLICT DO NOTHING;

INSERT INTO calendario_slots (dia, hora, tipo) VALUES
  ('Seg', '09:00', 'projeto-b'),
  ('Seg', '09:00', 'reuniao'),
  ('Seg', '11:00', 'descanso'),
  ('Ter', '14:00', 'reuniao'),
  ('Ter', '14:00', 'projeto-b'),
  ('Qua', '09:00', 'projeto-b'),
  ('Qua', '16:00', 'descanso'),
  ('Qui', '11:00', 'reuniao'),
  ('Sex', '14:00', 'projeto-b'),
  ('Sex', '14:00', 'descanso');

INSERT INTO estatisticas_tempo (periodo, categoria, horas) VALUES
  ('semana', 'Projeto A', 13.5),
  ('semana', 'Projeto B', 10.0),
  ('semana', 'Reunião', 6.5),
  ('semana', 'Estudos', 5.5),
  ('semana', 'Descanso', 4.5),
  ('hoje', 'Projeto A', 3.0),
  ('hoje', 'Projeto B', 2.0),
  ('hoje', 'Reunião', 1.5),
  ('hoje', 'Estudos', 0.8),
  ('hoje', 'Descanso', 0.7);

INSERT INTO projetos (nome, importancia, prazo, tarefas_concluidas, tarefas_total)
VALUES
  ('Projeto A — Cluster Kubernetes HA', 'Crítica', '02/12', 18, 22),
  ('Projeto B — Observabilidade Prometheus & Grafana', 'Alta', '04/12', 11, 16),
  ('Projeto C — Gateway de Comunicações', 'Média', '10/12', 7, 14),
  ('Projeto D — Otimização de Custos Cloud', 'Alta', '15/12', 5, 10);

INSERT INTO mensagens_chat (autor, conteudo) VALUES
  ('Lucas (Infra)', 'HPA validado no cluster de teste; latência p95 em 42ms.'),
  ('Camila', 'Perfeito! Vou anexar os prints do Grafana na pasta de evidências.');

INSERT INTO emails (destinatario, assunto, corpo) VALUES
  ('squad@solaris.io', 'Revisão da Arquitetura de 3 Camadas e HA', 'Lembrete de incluir diagrama, logs e dashboards na entrega final.');

INSERT INTO notas (titulo, conteudo) VALUES
  ('Notas da Arquitetura Solaris', '- 3 camadas: Frontend, Backend (Microsserviços), Dados\n- HA: >= 2 réplicas + probes + HPA\n- Observabilidade: /metrics, Grafana e logs JSON');