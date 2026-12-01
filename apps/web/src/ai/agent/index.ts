// Entry point of the document-exploration harness (docs/LLM.md A.7): a Conversation for the provider's adapter, and
// the loop that drives it.
import { openAnthropicConversation } from "./anthropic";
import { openOpenAiConversation } from "./openai";
import type { Conversation, ConversationInit } from "./types";

/** A new conversation with `init.provider` (Claude: Messages API via the SDK; otherwise OpenAI-compatible). */
export function openConversation(init: ConversationInit): Conversation {
  return init.provider.adapter === "anthropic" ? openAnthropicConversation(init) : openOpenAiConversation(init);
}

export { openAnthropicConversation } from "./anthropic";
export { openOpenAiConversation, toolsUnsupported } from "./openai";
export { BUDGET_NOTE, DEFAULT_BUDGET, LOCAL_BUDGET, NO_TOOLS_NOTE, callKey, runAgent, validateInput, type AgentResult, type AgentRun } from "./loop";
export type * from "./types";
