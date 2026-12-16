import { EventEmitter } from 'events';

class GreenEyeEventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    this.clients = new Set();
  }

  addClient(res, meta = {}) {
    const client = { res, meta, connectedAt: Date.now() };
    this.clients.add(client);
    return client;
  }

  removeClient(client) {
    this.clients.delete(client);
  }

  publish(eventType, payload = {}) {
    const envelope = {
      type: eventType,
      timestamp: new Date().toISOString(),
      data: payload
    };
    this.emit(eventType, envelope);

    const frame = `event: ${eventType}\ndata: ${JSON.stringify(envelope)}\n\n`;
    for (const client of this.clients) {
      try {
        client.res.write(frame);
      } catch {
        this.clients.delete(client);
      }
    }
    return envelope;
  }

  getClientCount() {
    return this.clients.size;
  }
}

const eventBus = new GreenEyeEventBus();

export function publishEvent(eventType, payload) {
  return eventBus.publish(eventType, payload);
}

export default eventBus;
