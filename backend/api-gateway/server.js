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
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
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

// Mantém o prefixo /api/... completo ao encaminhar para os microsserviços
app.use(createProxyMiddleware({
  target: TIME_SERVICE_URL,
  changeOrigin: true,
  pathFilter: ['/api/auth', '/api/overview', '/api/calendar', '/api/stats']
}));

app.use(createProxyMiddleware({
  target: COMMS_SERVICE_URL,
  changeOrigin: true,
  pathFilter: ['/api/comms', '/api/notes']
}));

app.listen(PORT, () => {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'INFO',
    service: SERVICE_NAME,
    msg: `API Gateway listening on port ${PORT}`
  }));
});