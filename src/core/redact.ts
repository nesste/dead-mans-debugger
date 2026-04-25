const patterns: RegExp[] = [
  /sk-[A-Za-z0-9_-]+/g,
  /ghp_[A-Za-z0-9_]+/g,
  /Bearer [A-Za-z0-9._~+/=-]+/g,
  /\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY)=["']?[^"'\s]+/g,
  /\b[A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|API_KEY)[A-Za-z0-9_]*=["']?[^"'\s]+/gi
];

export function redact(input: string): string {
  return patterns.reduce((text, pattern) => text.replace(pattern, '[REDACTED]'), input);
}

export function redactJson<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactJson(item)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) out[key] = redactJson(child);
    return out as T;
  }
  return value;
}
