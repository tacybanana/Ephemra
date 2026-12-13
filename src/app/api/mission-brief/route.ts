// POST /api/mission-brief: turns a verified ConjunctionAnalysisReport into a Zod-validated brief.
// The LLM only words the brief; every number and the decision come from the deterministic engine.
import { createHash } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  buildDeterministicFallbackBrief,
  buildMissionBriefUserPrompt,
  ConjunctionAnalysisReportSchema,
  deriveDecision,
  enforceTleCaveat,
  fmtKm,
  fmtMps,
  MISSION_BRIEF_SYSTEM_PROMPT,
  MissionBriefOutputSchema,
  missionBriefSchemaFor,
} from '@/lib/ai/missionPrompt';
import type { ConjunctionAnalysisReport, MissionBriefOutput } from '@/types/ephemra';

const MAX_BODY_BYTES = 256 * 1024;
const GEMINI_TIMEOUT_MS = 25_000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const RATE_LIMIT_WINDOW_MS = 60_000;
const CACHE_MAX_ENTRIES = 50;
const CACHE_TTL_MS = 10 * 60 * 1000;

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

interface CachedBriefEntry {
  brief: MissionBriefOutput;
  model: string;
  expiresAtMs: number;
}

const rateLimitStore = new Map<string, RateLimitBucket>();
const briefCache = new Map<string, CachedBriefEntry>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'local';
}

function checkRateLimit(ip: string, nowMs = Date.now()): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  if (rateLimitStore.size > 500) {
    for (const [k, bucket] of rateLimitStore) {
      if (nowMs >= bucket.resetAtMs) rateLimitStore.delete(k);
    }
  }
  const existing = rateLimitStore.get(ip);
  if (!existing || nowMs >= existing.resetAtMs) {
    rateLimitStore.set(ip, { count: 1, resetAtMs: nowMs + RATE_LIMIT_WINDOW_MS });
    return { allowed: true };
  }
  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  existing.count += 1;
  return { allowed: true };
}

function hashReport(report: ConjunctionAnalysisReport): string {
  return createHash('sha256').update(JSON.stringify(report)).digest('hex');
}

function getCachedBrief(key: string, nowMs = Date.now()): CachedBriefEntry | null {
  const entry = briefCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAtMs) {
    briefCache.delete(key);
    return null;
  }
  // Refresh LRU order
  briefCache.delete(key);
  briefCache.set(key, entry);
  return entry;
}

function setCachedBrief(key: string, brief: MissionBriefOutput, model: string, nowMs = Date.now()): void {
  if (briefCache.has(key)) {
    briefCache.delete(key);
  } else if (briefCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = briefCache.keys().next().value;
    if (oldestKey !== undefined) briefCache.delete(oldestKey);
  }
  briefCache.set(key, { brief, model, expiresAtMs: nowMs + CACHE_TTL_MS });
}

function fallback(report: ConjunctionAnalysisReport, warning: string) {
  return Response.json({ brief: buildDeterministicFallbackBrief(report), source: 'deterministic_fallback', warning });
}

/** True when the brief cites the engine's headline numbers verbatim (miss distance, and delta-V when a burn exists). */
function citesVerifiedNumbers(brief: MissionBriefOutput, report: ConjunctionAnalysisReport): boolean {
  const text = [brief.executiveSummary, brief.tradeoffAnalysis, ...brief.operationalChecklist].join(' ');
  const top = report.events[0];
  if (top && !text.includes(fmtKm(top.missDistanceKm))) return false;
  const m = report.recommendedManeuver;
  return !m || text.includes(fmtMps(m.deltaVMps));
}

export async function POST(request: Request) {
  const rate = checkRateLimit(getClientIp(request));
  if (!rate.allowed) {
    return Response.json(
      { error: 'Rate limit exceeded. Please wait before requesting another Mission Brief.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_BODY_BYTES) {
      return Response.json({ error: 'Payload too large.' }, { status: 413 });
    }
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    return Response.json({ error: 'Payload too large.' }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: 'Body must be valid JSON.' }, { status: 400 });
  }
  const parsed = ConjunctionAnalysisReportSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid ConjunctionAnalysisReport.', issues: z.flattenError(parsed.error) },
      { status: 400 },
    );
  }
  const report = parsed.data as ConjunctionAnalysisReport;

  const cacheKey = hashReport(report);
  const cached = getCachedBrief(cacheKey);
  if (cached) {
    return Response.json({ brief: cached.brief, source: 'gemini', model: cached.model, cached: true });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return fallback(report, 'GEMINI_API_KEY not configured; returned deterministic brief grounded in verified telemetry.');
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: buildMissionBriefUserPrompt(report),
      config: {
        systemInstruction: MISSION_BRIEF_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseJsonSchema: z.toJSONSchema(MissionBriefOutputSchema),
        temperature: 0.2,
        abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      },
    });
    const candidate = MissionBriefOutputSchema.safeParse(JSON.parse(response.text ?? ''));
    if (!candidate.success) {
      return fallback(report, 'Gemini output failed schema validation; returned deterministic brief.');
    }
    // Decision is deterministic; caveat is enforced for TLE-based reports.
    const brief = enforceTleCaveat({ ...candidate.data, decisionRecommendation: deriveDecision(report) }, report);
    if (!citesVerifiedNumbers(brief, report)) {
      return fallback(report, 'Gemini brief did not cite verified engine numbers; returned deterministic brief.');
    }
    const validated = missionBriefSchemaFor(report).parse(brief);
    setCachedBrief(cacheKey, validated, model);
    return Response.json({ brief: validated, source: 'gemini', model, cached: false });
  } catch (error) {
    // Never log the key; the message from the SDK is enough to diagnose quota/network issues.
    console.error('[mission-brief] Gemini call failed:', error instanceof Error ? error.message : error);
    return fallback(report, 'Gemini request failed (network, quota or key); returned deterministic brief.');
  }
}
