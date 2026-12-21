import { NextResponse, type NextRequest } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { anthropic, aiConfigured, AI_MODEL } from '@/lib/ai';
import { genderFromNames } from '@/lib/name-gender';

/*
  POST /api/gender

  Called by ManyChat's "Say hi to new followers" automation before it sends
  the welcome DM, so the DM only goes to men. Instagram never tells ManyChat a
  follower's gender, so this asks Claude to judge from the first name and the
  username, which is all ManyChat has.

      POST https://<host>/api/gender
      Authorization: Bearer <secret kept in ManyChat>
      { "first_name": "Jake", "username": "jakelifts" }
      -> { "gender": "male" }      // "male" | "female" | "unknown"

  The repo is public, so the secret itself is not in it: only its SHA-256.
  Anything that goes wrong answers "unknown", and ManyChat sends the DM on
  "unknown" — a failure here must never silently stop the welcome DMs.
*/

export const maxDuration = 30;

const SECRET_SHA256 = '33e4df5c52485d48474b8c04f41c9e0c1aafe53ef03a0f12ed1bf75d72497228';
const MODEL = process.env.GENDER_MODEL ?? 'claude-haiku-5-5';

function authorized(req: NextRequest) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const got = createHash('sha256').update(token).digest();
  return timingSafeEqual(got, Buffer.from(SECRET_SHA256, 'hex'));
}

const clean = (v: unknown) => (typeof v === 'string' ? v : '').replace(/[^\p{L}\p{N}._ '-]/gu, '').slice(0, 60).trim();

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body -> unknown */ }
  // ManyChat's "Full Contact Data" sends ig_username and name; a hand-built body sends username.
  const firstName = clean(body.first_name) || clean(body.name).split(' ')[0];
  const username = clean(body.username) || clean(body.ig_username);
  if (!firstName && !username) return NextResponse.json({ gender: 'unknown' });
  // The built-in name list decides first: it is instant, free and predictable.
  const listed = genderFromNames(firstName, username);
  if (listed !== 'unknown' || !aiConfigured()) return NextResponse.json({ gender: listed, via: 'names' });

  const ask = (model: string) =>
    anthropic.messages.create({
      model,
      max_tokens: 10,
      system:
        'You label an Instagram account as male, female or unknown from its display first name and username only. ' +
        'Use the name first; use the username when the name is missing or ambiguous. Brands, pages, couples, ' +
        'gender-neutral names and anything you are not fairly sure of are unknown. Reply with exactly one word: male, female or unknown.',
      messages: [{ role: 'user', content: `First name: ${firstName || '(none)'}\nUsername: ${username || '(none)'}` }],
    });
  let note = '';
  for (const model of [MODEL, AI_MODEL]) {
    try {
      const msg = await ask(model);
      const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('').toLowerCase();
      const gender = /\bfemale\b/.test(text) ? 'female' : /\bmale\b/.test(text) ? 'male' : 'unknown';
      return NextResponse.json({ gender, via: 'claude', raw: text.slice(0, 40) });
    } catch (e) {
      note = e instanceof Error ? e.message.slice(0, 160) : 'error';
    }
  }
  // Claude failed both times: fall back to the name list. The note is only for ManyChat's test panel.
  return NextResponse.json({ gender: genderFromNames(firstName, username), via: 'names', note });
}
