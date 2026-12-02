import { type Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { type DatabaseSync } from 'node:sqlite';
import { sha256 } from './db.ts';
import { verifyFirebaseIdToken } from './firebaseAuth.ts';

interface ConnectedClient {
  ws: WebSocket;
  role: 'parent' | 'device' | 'pairing';
  parentId: string;
  deviceId?: string;
  pairingId?: string;
}

export interface DeviceDisconnectedEvent {
  parentId: string;
  deviceId: string;
  disconnectedAt: string;
}

class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ConnectedClient>();
  private deviceDisconnectedHandler: ((event: DeviceDisconnectedEvent) => void) | null = null;

  onDeviceDisconnected(handler: (event: DeviceDisconnectedEvent) => void) {
    this.deviceDisconnectedHandler = handler;
  }

  attach(server: HttpServer, getDatabase: () => DatabaseSync) {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      try {
        const url = new URL(req.url || '/ws', 'http://localhost');
        const bearerToken = url.searchParams.get('token');
        const firebaseToken = url.searchParams.get('firebaseToken');
        const deviceToken = url.searchParams.get('deviceToken');
        const pairingToken = url.searchParams.get('pairingToken');
        const db = getDatabase();

        let client: ConnectedClient | null = null;

        if (firebaseToken) {
          const decoded = await verifyFirebaseIdToken(firebaseToken);
          if (!decoded || !decoded.emailVerified) {
            ws.close(4001, 'Unauthorized Firebase session');
            return;
          }
          client = { ws, role: 'parent', parentId: decoded.uid };
        } else if (bearerToken) {
          const session = db
            .prepare(
              `SELECT parent_id, pending_2fa, revoked_at, expires_at FROM device_sessions
               WHERE token_hash = ? AND session_type IN ('admin_web', 'admin_mobile')`
            )
            .get(sha256(bearerToken)) as
            | { parent_id: string; pending_2fa: number; revoked_at: string | null; expires_at: string }
            | undefined;

          if (!session || session.revoked_at || session.pending_2fa || new Date(session.expires_at).getTime() < Date.now()) {
            ws.close(4001, 'Unauthorized');
            return;
          }
          client = { ws, role: 'parent', parentId: session.parent_id };
        } else if (deviceToken) {
          const device = db
            .prepare(`SELECT id, parent_id FROM child_devices WHERE device_secret_hash = ?`)
            .get(sha256(deviceToken)) as { id: string; parent_id: string } | undefined;

          if (!device) {
            ws.close(4001, 'Unauthorized device');
            return;
          }
          client = { ws, role: 'device', parentId: device.parent_id, deviceId: device.id };

          db.prepare(`UPDATE child_devices SET online_status = 'online', last_sync_at = ? WHERE id = ?`).run(
            new Date().toISOString(),
            device.id
          );
          this.broadcastToParent(device.parent_id, {
            type: 'device:status',
            payload: { deviceId: device.id, online_status: 'online', last_sync_at: new Date().toISOString() },
          });
        } else if (pairingToken) {
          const pairing = db
            .prepare(`SELECT id, parent_id, expires_at FROM device_pairing_requests WHERE pairing_token_hash = ?`)
            .get(sha256(pairingToken)) as { id: string; parent_id: string; expires_at: string } | undefined;
          if (!pairing || new Date(pairing.expires_at).getTime() < Date.now()) {
            ws.close(4004, 'Pairing token invalid or expired');
            return;
          }
          client = { ws, role: 'pairing', parentId: pairing.parent_id, pairingId: pairing.id };
        } else {
          ws.close(4001, 'Missing credentials');
          return;
        }

        this.clients.add(client);
        ws.send(JSON.stringify({ type: 'ws:connected', payload: { role: client.role, deviceId: client.deviceId } }));

        ws.on('message', (raw) => {
          if (!client) return;
          try {
            const msg = JSON.parse(raw.toString()) as {
              type?: string;
              targetDeviceId?: string;
              sessionId?: string;
              signal?: unknown;
              stats?: { latencyMs?: number; bitrateKbps?: number };
            };

            if (msg.type === 'webrtc:signal') {
              if (client.role === 'parent' && msg.targetDeviceId) {
                this.sendToDevice(msg.targetDeviceId, {
                  type: 'webrtc:signal',
                  payload: {
                    from: 'parent',
                    sessionId: msg.sessionId,
                    signal: msg.signal,
                  },
                });
              } else if (client.role === 'device' && client.deviceId) {
                this.broadcastToParent(client.parentId, {
                  type: 'webrtc:signal',
                  payload: {
                    from: 'device',
                    deviceId: client.deviceId,
                    sessionId: msg.sessionId,
                    signal: msg.signal,
                  },
                });
              }
            } else if (msg.type === 'webrtc:stats' && msg.sessionId && msg.stats) {
              db.prepare(`UPDATE screen_sharing_sessions SET latency_ms = ?, bitrate_kbps = ? WHERE id = ?`).run(
                msg.stats.latencyMs ?? null,
                msg.stats.bitrateKbps ?? null,
                msg.sessionId
              );
              this.broadcastToParent(client.parentId, {
                type: 'screen_share:stats',
                payload: {
                  sessionId: msg.sessionId,
                  latencyMs: msg.stats.latencyMs,
                  bitrateKbps: msg.stats.bitrateKbps,
                },
              });
            } else if (msg.type === 'device:pong' && client.role === 'device' && client.deviceId) {
              const nowIso = new Date().toISOString();
              db.prepare(`UPDATE child_devices SET online_status = 'online', last_sync_at = ? WHERE id = ?`).run(
                nowIso,
                client.deviceId
              );
              this.broadcastToParent(client.parentId, {
                type: 'device:status',
                payload: { deviceId: client.deviceId, online_status: 'online', last_sync_at: nowIso },
              });
            }
          } catch {
            // Ignore malformed socket frames
          }
        });

        ws.on('close', () => {
          if (!client) return;
          this.clients.delete(client);
          if (client.role === 'device' && client.deviceId) {
            const stillConnected = Array.from(this.clients).some(
              (c) => c.role === 'device' && c.deviceId === client?.deviceId
            );
            if (!stillConnected) {
              const nowIso = new Date().toISOString();
              try {
                db.prepare(`UPDATE child_devices SET online_status = 'offline', last_sync_at = ? WHERE id = ?`).run(
                  nowIso,
                  client.deviceId
                );
                this.broadcastToParent(client.parentId, {
                  type: 'device:status',
                  payload: { deviceId: client.deviceId, online_status: 'offline', last_sync_at: nowIso },
                });
                this.deviceDisconnectedHandler?.({
                  parentId: client.parentId,
                  deviceId: client.deviceId,
                  disconnectedAt: nowIso,
                });
              } catch {
                // DB may be closed during test teardown
              }
            }
          }
        });
      } catch {
        ws.close(4000, 'Connection failed');
      }
    });
  }

  isDeviceConnected(deviceId: string): boolean {
    for (const c of this.clients) {
      if (c.role === 'device' && c.deviceId === deviceId && c.ws.readyState === WebSocket.OPEN) {
        return true;
      }
    }
    return false;
  }

  broadcastToParent(parentId: string, event: { type: string; payload: unknown }) {
    const serialized = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.role === 'parent' && c.parentId === parentId && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }

  sendToDevice(deviceId: string, event: { type: string; payload: unknown }) {
    const serialized = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.role === 'device' && c.deviceId === deviceId && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }

  sendToPairing(pairingId: string, event: { type: string; payload: unknown }) {
    const serialized = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.role === 'pairing' && c.pairingId === pairingId && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }
}

export const realtimeHub = new RealtimeHub();
