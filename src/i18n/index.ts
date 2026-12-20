import ar from './locales/ar.json';

/** Arabic is the source locale; other locales must provide the same keys. */
export type MessageKey = keyof typeof ar;

const messages: Record<MessageKey, string> = ar;

/** Returns the message for `key`, replacing `{name}` placeholders. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = messages[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * Formats a number with Western digits (0-9) regardless of locale,
 * as the interface uses them in every slider and size field.
 */
export function num(value: number, fractionDigits = 0): string {
  if (!Number.isFinite(value)) return '–';
  return value.toFixed(fractionDigits);
}

export const locale = { lang: 'ar', dir: 'rtl' } as const;
