// @vitest-environment node
/**
 * AuthenticationManager & ConnectionHealthMonitor Unit Tests
 *
 * Covers API key lifecycle, session expiry/reuse/limits, RBAC permissions,
 * localhost bypass, HTTP auth extraction, connection health tracking,
 * missed-ping alerts, recovery, stale eviction, and system health summaries.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AuthenticationManager = require('../../src/mcp-tools/AuthenticationManager.js');
const ConnectionHealthMonitor = require('../../src/mcp-tools/ConnectionHealthMonitor.js');

function makeReq({ ip = '203.0.113.5', headers = {} } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ip,
    socket: { remoteAddress: ip },
    get: name => lower[String(name).toLowerCase()],
  };
}

describe('AuthenticationManager', () => {
  let auth;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    auth = new AuthenticationManager({
      requireAuth: true,
      sessionTimeout: 1000,
      maxSessionsPerKey: 2,
      masterKey: 'master-secret-key',
    });
  });

  afterEach(() => {
    auth?.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('generates keys, rejects duplicate secrets, and invalidates active sessions on removeApiKey', () => {
    const generated = auth.generateApiKey(24);
    expect(typeof generated).toBe('string');
    expect(generated.length).toBeGreaterThanOrEqual(24);

    auth.addApiKey('scoped', 'scoped-secret', { permissions: ['read:genome'] });
    expect(() => auth.addApiKey('dup', 'scoped-secret')).toThrow(/Duplicate API key/);

    const session = auth.validateApiKey('scoped-secret');
    expect(session.valid).toBe(true);
    expect(auth.validateSession(session.sessionId).valid).toBe(true);

    expect(auth.removeApiKey('scoped-secret')).toBe(true);
    expect(auth.removeApiKey('missing-secret')).toBe(false);
    expect(auth.validateSession(session.sessionId).valid).toBe(false);
  });

  it('enforces maxSessionsPerKey and reuses active sessions when reuseSession is requested', () => {
    const s1 = auth.validateApiKey('master-secret-key', { type: 'ws' });
    const s2 = auth.validateApiKey('master-secret-key', { type: 'ws' });
    expect(s1.valid).toBe(true);
    expect(s2.valid).toBe(true);

    const s3 = auth.validateApiKey('master-secret-key', { type: 'ws' });
    expect(s3).toEqual({ valid: false, error: 'Maximum sessions reached for this API key' });

    const reused = auth.validateApiKey('master-secret-key', { type: 'http' }, { reuseSession: true });
    expect(reused.valid).toBe(true);
    expect([s1.sessionId, s2.sessionId]).toContain(reused.sessionId);
  });

  it('expires sessions after sessionTimeout and cleans them up', () => {
    const s = auth.validateApiKey('master-secret-key');
    expect(auth.validateSession('missing-session')).toEqual({ valid: false, error: 'Session not found' });

    vi.advanceTimersByTime(1001);
    auth.cleanupExpiredSessions();
    expect(auth.getStatistics()).toMatchObject({ totalApiKeys: 1, totalSessions: 0, activeSessions: 0 });
    expect(auth.validateSession(s.sessionId)).toEqual({ valid: false, error: 'Session not found' });

    const s2 = auth.validateApiKey('master-secret-key');
    vi.advanceTimersByTime(1001);
    expect(auth.validateSession(s2.sessionId)).toEqual({ valid: false, error: 'Session expired' });
  });

  it('evaluates admin, wildcard, explicit, and invalid-session permissions', () => {
    auth.addApiKey('reader', 'reader-secret', { permissions: ['genome:read'] });
    const master = auth.validateApiKey('master-secret-key');
    const reader = auth.validateApiKey('reader-secret');

    expect(auth.hasPermission(master.sessionId, 'anything:write')).toBe(true);
    expect(auth.hasPermission(reader.sessionId, 'genome:read')).toBe(true);
    expect(auth.hasPermission(reader.sessionId, 'genome:write')).toBe(false);
    expect(auth.hasPermission('invalid-id', 'genome:read')).toBe(false);
  });

  it('authenticates HTTP requests via Bearer or raw token and respects enableLocalBypass', () => {
    expect(auth.authenticateRequest(makeReq())).toEqual({ valid: false, error: 'No authorization header' });
    expect(auth.authenticateRequest(makeReq({ headers: { Authorization: 'Bearer master-secret-key' } })).valid).toBe(
      true
    );
    expect(auth.authenticateRequest(makeReq({ headers: { Authorization: 'master-secret-key' } })).valid).toBe(true);
    expect(auth.authenticateRequest(makeReq({ headers: { Authorization: 'Bearer wrong' } })).valid).toBe(false);

    expect(auth.isLocalhost(null)).toBe(false);
    expect(auth.isLocalhost(makeReq({ ip: '127.0.0.1' }))).toBe(true);
    expect(auth.isLocalhost(makeReq({ ip: '::1' }))).toBe(true);
    expect(auth.isLocalhost(makeReq({ ip: '::ffff:127.0.0.1' }))).toBe(true);
    expect(auth.isLocalhost(makeReq({ ip: '198.51.100.2' }))).toBe(false);

    const bypass = new AuthenticationManager({ requireAuth: true, enableLocalBypass: true, sessionTimeout: 1000 });
    try {
      const local1 = bypass.authenticateRequest(makeReq({ ip: '127.0.0.1' }));
      const local2 = bypass.authenticateRequest(makeReq({ ip: '::1' }));
      expect(local1.valid).toBe(true);
      expect(local1.keyId).toBe('local-bypass');
      expect(local2.sessionId).toBe(local1.sessionId);
      expect(bypass.authenticateRequest(makeReq({ ip: '198.51.100.2' })).valid).toBe(false);
    } finally {
      bypass.destroy();
    }
  });
});

describe('ConnectionHealthMonitor', () => {
  let monitor;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    monitor = new ConnectionHealthMonitor({
      pingInterval: 1000,
      timeoutThreshold: 2000,
      healthCheckInterval: 500,
      maxMissedPings: 2,
    });
  });

  afterEach(() => {
    monitor?.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('tracks registration, missed pings, unhealthy transition, and recovery', () => {
    const events = [];
    monitor.on('connectionRegistered', c => events.push(['registered', c.id]));
    monitor.on('connectionUnhealthy', c => events.push(['unhealthy', c.id]));
    monitor.on('connectionRecovered', c => events.push(['recovered', c.id]));

    monitor.registerConnection('c1', { type: 'sse', ip: '127.0.0.1' });
    monitor.recordMissedPing('c1');
    expect(monitor.getConnectionHealth('c1').isHealthy).toBe(true);

    monitor.recordMissedPing('c1');
    expect(monitor.getConnectionHealth('c1').isHealthy).toBe(false);
    expect(monitor.getSystemHealth().status).toBe('unhealthy');

    monitor.recordPing('c1');
    expect(monitor.getConnectionHealth('c1').isHealthy).toBe(true);
    expect(monitor.getSystemHealth().status).toBe('healthy');
    expect(events).toEqual([
      ['registered', 'c1'],
      ['unhealthy', 'c1'],
      ['recovered', 'c1'],
    ]);
  });

  it('records tool executions, error rates, and degraded system health', () => {
    monitor.registerConnection('c1', { type: 'sse' });
    monitor.registerConnection('c2', { type: 'websocket' });
    monitor.recordToolExecution('c1', 'get_sequence', 100, true);
    monitor.recordToolExecution('c1', 'blast_search', 300, false);
    monitor.recordMissedPing('c2');
    monitor.recordMissedPing('c2');

    const c1 = monitor.getConnectionHealth('c1');
    expect(c1.stats.averageResponseTime).toBe(200);
    expect(c1.stats.errorRate).toBe(0.5);

    const sys = monitor.getSystemHealth();
    expect(sys.status).toBe('degraded');
    expect(sys.connections.byType).toEqual({ sse: 1, websocket: 1 });
    expect(sys.metrics.totalToolExecutions).toBe(2);
    expect(sys.metrics.totalErrors).toBe(1);
    expect(monitor.getConnectionHealth('missing')).toEqual({ exists: false, error: 'Connection not found' });
    expect(monitor.getAllConnections()).toHaveLength(2);
  });

  it('emits pingRequired, marks stale connections, and auto-expires after 2x timeoutThreshold', () => {
    const pinged = [];
    const stale = [];
    const expired = [];
    monitor.on('pingRequired', ({ connectionId }) => pinged.push(connectionId));
    monitor.on('connectionStale', c => stale.push(c.id));
    monitor.on('connectionExpired', c => expired.push(c.id));

    monitor.registerConnection('c1', { type: 'http' });
    vi.advanceTimersByTime(1001);
    monitor.performPingCheck();
    expect(pinged).toContain('c1');

    vi.advanceTimersByTime(1500);
    monitor.performHealthCheck();
    expect(stale).toContain('c1');
    expect(monitor.getConnectionHealth('c1').isHealthy).toBe(false);

    vi.advanceTimersByTime(2000);
    monitor.performHealthCheck();
    expect(expired).toContain('c1');
    expect(monitor.getConnectionHealth('c1').exists).toBe(false);
  });
});
