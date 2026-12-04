import type { PermissionAction } from "@sapiens/config";
import type { NormalizedUsage } from "@sapiens/providers";
import type { PermissionReply } from "./permissions";
import type { AgentStopReason } from "./types";

export interface AgentEvents {
  "step.start": { step: number };
  "step.finish": { step: number; finishReason: string; usage: NormalizedUsage };
  "text.delta": { text: string };
  "reasoning.delta": { text: string };
  "permission.request": {
    id: string;
    tool: string;
    action: PermissionAction;
    resources: readonly string[];
    save?: readonly string[];
  };
  "permission.result": {
    id: string;
    tool: string;
    action: PermissionAction;
    resources: readonly string[];
    approval: PermissionReply;
    approved: boolean;
    message?: string;
  };
  "steering.delivered": { id: string; step: number };
  "tool.start": { id: string; name: string; input: unknown };
  "tool.end": {
    id: string;
    name: string;
    output: string;
    durationMs: number;
    isError: boolean;
  };
  compaction: {
    compacted: boolean;
    summarizedMessages: number;
    prunedToolResults: number;
    beforeTokens: number;
    afterTokens: number;
    error?: string;
  };
  usage: NormalizedUsage;
  error: { message: string; fatal: boolean };
  "turn.finish": { stopReason: AgentStopReason; steps: number; usage: NormalizedUsage };
}

export type EventListener<Event> = (event: Event) => void;

export class EventBus<Events extends object> {
  private readonly listeners = new Map<keyof Events, Set<EventListener<unknown>>>();

  on<Key extends keyof Events>(type: Key, listener: EventListener<Events[Key]>): () => void {
    const set = this.listeners.get(type) ?? new Set<EventListener<unknown>>();
    this.listeners.set(type, set);
    const wrapped = listener as EventListener<unknown>;
    set.add(wrapped);
    return () => {
      set.delete(wrapped);
      if (set.size === 0) {
        this.listeners.delete(type);
      }
    };
  }

  emit<Key extends keyof Events>(type: Key, event: Events[Key]): void {
    const set = this.listeners.get(type);
    if (set === undefined) {
      return;
    }
    for (const listener of set) {
      listener(event);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
