import { z } from "zod";
import type { ToolDefinition } from "./types";

export const TODO_STATUSES = ["pending", "in_progress", "completed"] as const;

export const todoInputSchema = z
  .object({
    todos: z
      .array(
        z
          .object({
            content: z.string().min(1).describe("What needs to be done."),
            status: z
              .enum(TODO_STATUSES)
              .default("pending")
              .describe("Task state: pending, in_progress, or completed."),
          })
          .strict(),
      )
      .max(100)
      .describe(
        "The complete task list after this update. Replace the whole list each call; do not append.",
      ),
  })
  .strict();

export type TodoInput = z.infer<typeof todoInputSchema>;

function marker(status: (typeof TODO_STATUSES)[number]): string {
  switch (status) {
    case "in_progress":
      return "[~]";
    case "completed":
      return "[x]";
    default:
      return "[ ]";
  }
}

export function formatTodoList(todos: TodoInput["todos"]): string {
  if (todos.length === 0) {
    return "No tasks.";
  }

  const lines = todos.map((todo) => `${marker(todo.status)} ${todo.content}`);
  const pending = todos.filter((todo) => todo.status === "pending").length;
  const inProgress = todos.filter((todo) => todo.status === "in_progress").length;
  const completed = todos.filter((todo) => todo.status === "completed").length;
  return `${lines.join("\n")}\n\n${pending} pending · ${inProgress} in progress · ${completed} completed`;
}

export const todoTool: ToolDefinition = {
  name: "todo",
  description:
    "Track the session task list. Pass the complete list of tasks with their current status (pending, in_progress, completed) on every call. Use it for multi-step work so progress and open tasks stay visible.",
  inputSchema: todoInputSchema,
  readOnly: true,
  needsPermission: false,
  pathParams: [],
  async execute(rawInput) {
    const input = todoInputSchema.parse(rawInput);
    return formatTodoList(input.todos);
  },
};
