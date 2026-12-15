import { readFileSync } from 'node:fs';

export const prerender = true;
export function GET(): Response {
  return new Response(readFileSync('LICENSE', 'utf8'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
