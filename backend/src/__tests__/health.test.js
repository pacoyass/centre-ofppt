import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

// A simple mock of the app for the health check
const app = express();
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: expect.any(String) });
});

describe('Health Check API', () => {
  it('should return 200 OK', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });
});
