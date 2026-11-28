import type { AgentEvents, EventBus } from "@sapiens/core";

export interface JsonStream {
  write(chunk: string): unknown;
}

export interface JsonRenderer {
  close(): void;
}

type EventName = keyof AgentEvents;

export function attachJsonRenderer(
  events: EventBus<AgentEvents>,
  stdout: JsonStream,
): JsonRenderer {
  const unsubscribers: Array<() => void> = [];

  function mirror<Key extends EventName>(type: Key): void {
    unsubscribers.push(
      events.on(type, (event) => {
        const payload = event as Record<string, unknown>;
        stdout.write(`${JSON.stringify({ type, ...payload })}\n`);
      }),
    );
  }

  const names: EventName[] = [
    "step.start",
    "step.finish",
    "text.delta",
    "reasoning.delta",
    "permission.request",
    "permission.result",
    "tool.start",
    "tool.end",
    "compaction",
    "usage",
    "error",
    "turn.finish",
  ];
  for (const name of names) {
    mirror(name);
  }

  return {
    close() {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
      unsubscribers.length = 0;
    },
  };
}
