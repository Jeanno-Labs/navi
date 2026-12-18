import { generateText, type LanguageModel, type ModelMessage } from 'ai'

/** Share of the window left for the system prompt, the answer, and estimate error. */
export const RESERVE = 0.3
const TAIL_SHARE = 1 / 3
/** The least a turn's own compaction must fold away, as a share of the budget. */
const WORTH = 0.2
/** A conversation before the turn no bigger than this share is left as it is. */
const SMALL = 0.1

/** What an image counts as, whatever its size in bytes (HAR-8). */
const IMAGE_TOKENS = 1000

/** Four characters a token: crude, but a tokenizer per backend is not worth it. */
export function estimateTokens(messages: ModelMessage[]): number {
  let images = 0
  const json = JSON.stringify(messages, function (key, value) {
    // An attached image's base64 would read as hundreds of thousands of tokens.
    if (key === 'data' && typeof value === 'string' && String(this?.mediaType ?? '').startsWith('image/')) {
      images++
      return ''
    }
    return value
  })
  return Math.ceil(json.length / 4) + images * IMAGE_TOKENS
}

export function budget(contextWindow: number): number {
  return Math.floor(contextWindow * (1 - RESERVE))
}

/**
 * The tail is the most recent messages that fit, but it may only start at a
 * user message: an assistant tool call without its result, or a result without
 * its call, is rejected by every backend.
 */
export function split(messages: ModelMessage[], keepTokens: number) {
  let start = messages.length
  let size = 0
  let cut = messages.length
  for (let i = messages.length - 1; i >= 0; i--) {
    size += estimateTokens([messages[i]])
    if (size > keepTokens) break
    if (messages[i].role === 'user') cut = i
    start = i
  }
  // A tail that never reached a user message would be malformed; keep none.
  const at = start <= cut ? cut : messages.length
  return { head: messages.slice(0, at), tail: messages.slice(at) }
}

const SUMMARISE = [
  'Summarise the conversation so far for your own later use. Keep: what the',
  'user is trying to do, what was found (file paths, line numbers, commands,',
  'errors, decisions), which files were changed and how, which checks were run',
  'and how they came out, and what is still open. Drop pleasantries and',
  'narration. Plain text, no preamble.',
].join(' ')

export async function summarise(model: LanguageModel, head: ModelMessage[], abortSignal?: AbortSignal): Promise<string | null> {
  try {
    const { text } = await generateText({
      model,
      system: SUMMARISE,
      messages: [...head, { role: 'user', content: 'Write the summary now.' }],
      abortSignal,
    })
    return text.trim() || null
  } catch {
    return null
  }
}

export interface Compacted {
  messages: ModelMessage[]
  /** How many messages were folded away; 0 when nothing changed. */
  compacted: number
}

export async function compact(
  model: LanguageModel,
  messages: ModelMessage[],
  o: { contextWindow: number; extraTokens?: number },
): Promise<Compacted> {
  const limit = budget(o.contextWindow)
  if (estimateTokens(messages) + (o.extraTokens ?? 0) <= limit) return { messages, compacted: 0 }
  const { head, tail } = split(messages, Math.floor(limit * TAIL_SHARE))
  if (!head.length) return { messages, compacted: 0 }
  const summary = await summarise(model, head)
  return { messages: [...earlierAs(summary), ...tail], compacted: head.length }
}

/** A failed summary still frees the room; losing the oldest turns beats failing this one. */
const earlierAs = (summary: string | null): ModelMessage[] =>
  summary
    ? [
        { role: 'user', content: `Summary of the earlier conversation:\n${summary}` },
        { role: 'assistant', content: 'Understood.' },
      ]
    : []

const ROOM = '(navi: to make room, '
const ROOM_NOTE = /^\(navi: to make room, [\s\S]*?\)\n\n/

/** A prompt with the note above it, in place of one from before; a blank line would end the note early. */
function noted(prompt: ModelMessage, note: string): ModelMessage {
  const add = (text: string) => `${ROOM}${note.replace(/\n\s*\n/g, '\n')})\n\n${text.replace(ROOM_NOTE, '')}`
  if (prompt.role !== 'user') return prompt
  if (typeof prompt.content === 'string') return { ...prompt, content: add(prompt.content) }
  const at = prompt.content.findLastIndex((p) => p.type === 'text')
  return { ...prompt, content: prompt.content.map((p, i) => (i === at && p.type === 'text' ? { ...p, text: add(p.text) } : p)) }
}

/**
 * Makes room within a turn (SES-23): its earlier steps become a note above its
 * prompt, as navi's other notes are, so whatever reads a saved conversation
 * still finds the prompt and no answer that was never given. Null when too
 * little would be freed to be worth a model call.
 */
export async function compactTurn(
  model: LanguageModel,
  messages: ModelMessage[],
  promptAt: number,
  o: { contextWindow: number; abortSignal?: AbortSignal; /** Tokens the backend counted for each one estimated. */ ratio?: number },
): Promise<(Compacted & { promptAt: number }) | null> {
  const limit = budget(o.contextWindow) / Math.max(1, o.ratio ?? 1)
  const starts = messages.flatMap((m, i) => (m.role === 'assistant' && i > promptAt ? [i] : []))
  // The last step always stays: its results are what the model is about to read.
  let cut = starts.at(-1) ?? messages.length
  for (const i of starts.toReversed()) {
    if (estimateTokens(messages.slice(i)) > limit * TAIL_SHARE) break
    cut = i
  }
  const earlier = messages.slice(0, promptAt)
  const small = estimateTokens(earlier) <= limit * SMALL
  if (estimateTokens([...(small ? [] : earlier), ...messages.slice(promptAt + 1, cut)]) < limit * WORTH) return null
  const [steps, talk] = await Promise.all([
    summarise(model, messages.slice(0, cut), o.abortSignal),
    small ? null : summarise(model, earlier, o.abortSignal),
  ])
  if (o.abortSignal?.aborted) return null
  const before = small ? earlier : earlierAs(talk)
  const note = steps
    ? `your steps so far on the request below were summarised. Go on from there. What was done:\n${steps}`
    : 'your steps so far on the request below are no longer here. See how things stand, and go on.'
  return {
    messages: [...before, noted(messages[promptAt], note), ...messages.slice(cut)],
    compacted: cut - 1 - (small ? promptAt : 0),
    promptAt: before.length,
  }
}
