import { InboundMessage, OutboundMessage } from '../shared/messages';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();

type Listener = (msg: InboundMessage) => void;
const listeners = new Set<Listener>();

window.addEventListener('message', (event: MessageEvent<InboundMessage>) => {
  for (const listener of listeners) {
    listener(event.data);
  }
});

export function postMessage(msg: OutboundMessage): void {
  vscode.postMessage(msg);
}

export function onMessage(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let counter = 0;
export function newRequestId(): string {
  counter += 1;
  return `req-${Date.now()}-${counter}`;
}
