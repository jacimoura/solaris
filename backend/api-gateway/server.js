const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 8080;
const SERVICE_NAME = 'api-gateway';

const TIME_SERVICE_URL = process.env.TIME_SERVICE_URL || 'http://localhost:3001';
const COMMS_SERVICE_URL = process.env.COMMS_SERVICE_URL || 'http://localhost:3002';

const register = new client.Registry();
client.collectDefaultMetrics({ register });

const gatewayRequestsTotal = new client.Counter({
  name: 'solaris_gateway_requests_total',
  help: 'Total de requisições roteadas pelo API Gateway',
  labelNames: ['target', 'method', 'status'],
  registers: [register]
});

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-User-Id');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use((req, res, next) => {
  res.on('finish', () => {
    if (req.path === '/health' || req.path === '/metrics') return;
    const target = req.path.startsWith('/api/comms') || req.path.startsWith('/api/notes')
      ? 'comms-notes-service'
      : 'time-analytics-service';
    gatewayRequestsTotal.inc({ target, method: req.method, status: res.statusCode });
  });
  next();
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: SERVICE_NAME });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

app.use(createProxyMiddleware({
  target: TIME_SERVICE_URL,
  changeOrigin: true,
  pathFilter: ['/api/auth', '/api/overview', '/api/calendar', '/api/stats', '/api/projects', '/api/tasks'],
  on: {
    error: (err, req, res) => {
      if (!res.headersSent) {
        res.status(502).json({
          error: 'Falha ao sincronizar telemetria com a Solaris Corp.',
          detail: err.message
        });
      }
    }
  }
}));

app.use(createProxyMiddleware({
  target: COMMS_SERVICE_URL,
  changeOrigin: true,
  pathFilter: ['/api/comms', '/api/notes'],
  on: {
    error: (err, req, res) => {
      if (!res.headersSent) {
        res.status(502).json({
          error: 'Canal de comunicações indisponível no núcleo Solaris.',
          detail: err.message
        });
      }
    }
  }
}));

app.listen(PORT, () => {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'INFO',
    service: SERVICE_NAME,
    msg: `API Gateway listening on port ${PORT}`
  }));
});
