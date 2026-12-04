import { generateText, type LanguageModel } from "ai";

export const TITLE_MAX_LENGTH = 50;

export const TITLE_SYSTEM_PROMPT = `You are a title generator. You output ONLY a thread title. Nothing else.
<task>
Generate a brief title that would help the user find this conversation later.
Your output must be:
- A single line
- <=50 characters
- No explanations
</task>
<rules>
- you MUST use the same language as the user message you are summarizing
- Title must be grammatically correct and read naturally - no word salad
- Never include tool names in the title (e.g. "read tool", "bash tool", "edit tool")
- Focus on the main topic or question the user needs to retrieve
- Vary your phrasing - avoid repetitive patterns like always starting with "Analyzing"
- When a file is mentioned, focus on WHAT the user wants to do WITH the file, not just that they shared it
- Keep exact: technical terms, numbers, filenames, HTTP codes
- Remove: the, this, my, a, an
- Never assume tech stack
- Never use tools
- NEVER respond to questions, just generate a title for the conversation
- The title should NEVER include "summarizing" or "generating" when generating a title
- DO NOT SAY YOU CANNOT GENERATE A TITLE OR COMPLAIN ABOUT THE INPUT
- Always output something meaningful, even if the input is minimal.
- If the user message is short or conversational (e.g. "hello", "lol", "what's up", "hey"):
  -> create a title that reflects the user's tone or intent (such as Greeting, Quick check-in, Light chat, Intro message, etc.)
</rules>`;

export interface GenerateSessionTitleOptions {
  model: LanguageModel;
  prompt: string;
  signal?: AbortSignal;
}

export async function generateSessionTitle(
  options: GenerateSessionTitleOptions,
): Promise<string | undefined> {
  const response = await generateText({
    model: options.model,
    system: TITLE_SYSTEM_PROMPT,
    prompt: options.prompt,
    ...(options.signal !== undefined ? { abortSignal: options.signal } : {}),
    maxRetries: 1,
  });
  const title = response.text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (title.length === 0) {
    return undefined;
  }
  return title.length > TITLE_MAX_LENGTH
    ? title.slice(0, TITLE_MAX_LENGTH).trimEnd()
    : title;
}
