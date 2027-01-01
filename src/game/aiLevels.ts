export const AI_LEVELS = ['easy', 'normal', 'hard'] as const
export type AiLevel = (typeof AI_LEVELS)[number]
export const isAiLevel = (value: unknown): value is AiLevel => (AI_LEVELS as readonly unknown[]).includes(value)
