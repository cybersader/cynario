import type { APIRoute } from 'astro';
import { buildId, version, commitHash } from '@/lib/version';

export const prerender = true;
export const GET: APIRoute = () =>
  new Response(JSON.stringify({ schemaVersion: 1, buildId, version, gitHash: commitHash }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
