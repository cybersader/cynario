import { readFileSync } from 'node:fs';

// Prerender the generator's checked-in output, including in builds without Git metadata.
export const prerender = true;
export function GET(): Response {
  return new Response(readFileSync('THIRD-PARTY-NOTICES.md', 'utf8'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
