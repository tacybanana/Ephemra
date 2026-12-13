// POST /api/mission-brief: turns a verified ConjunctionAnalysisReport into a Zod-validated brief.
// The LLM only words the brief; every number and the decision come from the deterministic engine.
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

const MAX_BODY_BYTES = 1_000_000;
const GEMINI_TIMEOUT_MS = 25_000;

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
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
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
    return Response.json({ brief: missionBriefSchemaFor(report).parse(brief), source: 'gemini', model });
  } catch (error) {
    // Never log the key; the message from the SDK is enough to diagnose quota/network issues.
    console.error('[mission-brief] Gemini call failed:', error instanceof Error ? error.message : error);
    return fallback(report, 'Gemini request failed (network, quota or key); returned deterministic brief.');
  }
}
