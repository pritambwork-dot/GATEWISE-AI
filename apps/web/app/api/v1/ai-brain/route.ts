import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Server-side Gatewise AI Brain endpoint (Gemini 2.0 Flash).
 * Reads GEMINI_API_KEY from server environment variables only (never exposed to client).
 */
export async function POST(req: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: 'GEMINI_API_KEY is not configured on the server.' },
      { status: 503 },
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const prompt = String(body.prompt || 'Summarize current gate security status.').slice(0, 2000);
    const imageBase64 = typeof body.image === 'string' ? body.image : undefined;

    const parts: any[] = [{ text: prompt }];
    if (imageBase64 && imageBase64.startsWith('data:image/')) {
      const match = imageBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (match) {
        parts.push({
          inline_data: {
            mime_type: match[1],
            data: match[2],
          },
        });
      }
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { ok: false, error: `AI Brain upstream error (${res.status})`, details: errText.slice(0, 200) },
        { status: res.status },
      );
    }

    const data = await res.json();
    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response generated.';
    return NextResponse.json({ ok: true, model: 'gemini-2.0-flash', reply });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'AI Brain request failed.' },
      { status: 500 },
    );
  }
}
