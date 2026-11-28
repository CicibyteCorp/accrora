import type { tr } from './messages/tr.ts';

export type MessageKey = keyof typeof tr;
export type Messages = Record<MessageKey, string>;
