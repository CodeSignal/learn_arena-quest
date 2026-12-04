export function sanitizeDisplayName(raw: string): string {
  const withoutTags = raw.replace(/<[^>]*>/g, '');
  let stripped = '';
  for (const char of withoutTags) {
    if (char.charCodeAt(0) >= 32) {
      stripped += char;
    }
  }
  const clipped = stripped.trim().slice(0, 24);
  return clipped.length > 0 ? clipped : 'Hunter';
}
