import prisma from "../../config/prisma.js";
import { httpError } from "./ijsds2.constants.js";
import { fetchFileBuffer, extractText } from "./manuscriptParser.js";
import { invokeStructuredTask } from "./aiGateway.service.js";

/**
 * Editor-triggered AI-Assisted Peer Review (IJSDS Editorial Production Guide).
 * Runs alongside human peer review when an Editor explicitly invokes it on a submission.
 *
 * Core principle: "Fix what you can prove. Never invent what you cannot."
 *  - British spelling in editorial commentary and draft author emails.
 *  - Never writes declarations for the author; never fabricates citations or data.
 *  - Never sends emails automatically — returns a draft for the Editor to review.
 */

export const EDITORIAL_REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "verdict",
    "summary",
    "conformance",
    "findings",
    "missingItems",
    "authorEmailDraft",
  ],
  properties: {
    verdict: {
      type: "string",
      enum: [
        "READY_TO_PUBLISH",
        "PUBLISH_AS_IS",
        "REVISIONS_RECOMMENDED",
        "EDITOR_DECISION_NEEDED",
      ],
    },
    summary: { type: "string" },
    conformance: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["check", "status", "note"],
        properties: {
          check: { type: "string" },
          status: { type: "string", enum: ["pass", "warn", "fail"] },
          note: { type: "string" },
        },
      },
    },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "findingType",
          "severity",
          "title",
          "description",
          "evidenceExcerpt",
          "recommendedAction",
        ],
        properties: {
          findingType: {
            type: "string",
            enum: [
              "methodology",
              "statistics",
              "citations",
              "declarations",
              "structure",
              "clarity",
              "ethics",
            ],
          },
          severity: { type: "string", enum: ["blocker", "serious", "minor"] },
          title: { type: "string" },
          description: { type: "string" },
          evidenceExcerpt: { type: "string" },
          recommendedAction: { type: "string" },
        },
      },
    },
    missingItems: {
      type: "array",
      items: { type: "string" },
    },
    authorEmailDraft: {
      type: "object",
      additionalProperties: false,
      required: ["subject", "body"],
      properties: {
        subject: { type: "string" },
        body: { type: "string" },
      },
    },
  },
};

const EDITORIAL_REVIEW_SYSTEM_PROMPT = `You are an experienced academic editorial reviewer assisting the Editor of the International Journal of Social Work and Development Studies (IJSDS, Rivers State University, Nigeria).
Your job is to perform a thorough, evidence-backed AI-assisted editorial peer review when the Editor requests one alongside human peer review.

CORE PRINCIPLE:
"Fix what you can prove. Never invent what you cannot."

STANDING RULES:
1. Use British spelling throughout (organise, behaviour, programme, centre, analyse).
2. Never use em dashes (—) anywhere in your output.
3. Never invent declarations (conflict of interest, funding, AI use, ethics approval, consent), author names, statistics, or citations. If something is missing, list it clearly under missingItems ("Going out with").
4. Check for:
   - Abstract vs. methodology / results alignment
   - Statistical & percentage consistency (counts vs percentages, p-values vs test statistics)
   - In-text citations vs. reference list completeness & APA 7th consistency
   - Required declarations (conflict of interest, funding, ethics approval, AI disclosure)
   - Ethics / participant identifiability concerns
   - Keywords count (5–7 recommended) and overall scholarly clarity
5. Every finding MUST include a short verbatim evidenceExcerpt from the manuscript (or "Not present in manuscript" for missing items).
6. Draft a polite, plain British-English authorEmailDraft (never sent automatically) listing any missing items or clarifications needed, signed off as "[EDITOR NAME], Editor, IJSDS (https://www.ijsds.org)".`;

const TASK_NAME = "editorial_peer_review";

export const getLatestAiEditorialReview = async (submissionId) => {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { id: true, article_id: true },
  });
  if (!submission) throw httpError(404, "Submission not found");

  const run = await prisma.aiTaskRun.findFirst({
    where: {
      article_id: submission.article_id,
      task: TASK_NAME,
      status: "COMPLETED",
    },
    orderBy: { created_at: "desc" },
  });
  if (!run) return null;

  return {
    runId: run.id,
    submissionId: submission.id,
    articleId: submission.article_id,
    provider: run.provider,
    model: run.model,
    costUsd: Number(run.cost_usd ?? 0),
    createdAt: run.created_at.toISOString(),
    review: run.metadata?.review ?? null,
  };
};

export const runAiEditorialReview = async (submissionId) => {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      article: {
        include: {
          file_versions: { where: { is_archived: false }, orderBy: { version_number: "desc" } },
        },
      },
      manuscript: true,
    },
  });
  if (!submission || !submission.article) throw httpError(404, "Submission not found");

  const article = submission.article;
  const fileUrl =
    article.file_versions?.find((f) => f.file_url?.toLowerCase().endsWith(".docx"))?.file_url ??
    article.file_versions?.[0]?.file_url ??
    article.manuscript_file_url;

  let manuscriptText = "";
  if (fileUrl) {
    try {
      const buf = await fetchFileBuffer(fileUrl);
      manuscriptText = await extractText(buf, fileUrl);
    } catch (err) {
      console.warn("[editorial-review-ai] file text extraction warning:", err.message);
    }
  }

  const aiResult = await invokeStructuredTask({
    manuscriptId: submission.manuscript?.id ?? null,
    articleId: article.id,
    stage: "stage4",
    task: "stage6a_copyedit", // reuses the enabled OpenAI gpt-5 -> gpt-5-mini commercial route
    systemPrompt: EDITORIAL_REVIEW_SYSTEM_PROMPT,
    userPrompt: `Manuscript Metadata:
Title: ${article.title}
Keywords: ${(article.keywords ?? []).join(", ") || "None"}
Funding statement on record: ${article.funding_info ? "YES" : "NO"}
COI statement on record: ${article.conflicts_of_interest ? "YES" : "NO"}

Abstract:
${article.abstract ?? ""}

Full Manuscript Text (truncated to 32,000 chars if longer):
${manuscriptText.slice(0, 32000)}`,
    jsonSchema: EDITORIAL_REVIEW_SCHEMA,
    idempotencyKey: `editorial-review:${submission.id}:${Date.now()}`,
  });

  if (aiResult.skipped) {
    throw httpError(409, `AI Editorial Review skipped (${aiResult.reason}). Check OPENAI_API_KEY configuration.`);
  }

  // Persist the structured review in ai_task_runs so it survives page reloads without needing a new migration
  const saved = await prisma.aiTaskRun.create({
    data: {
      manuscript_id: submission.manuscript?.id ?? null,
      article_id: article.id,
      stage: "stage4",
      task: TASK_NAME,
      idempotency_key: `editorial-review-saved:${submission.id}:${Date.now()}`,
      status: "COMPLETED",
      provider: aiResult.provider,
      model: aiResult.model,
      prompt_version: "editorial-guide-v1.0",
      policy_version: "v2.4.2-PROD",
      input_tokens: aiResult.usage?.inputTokens ?? 0,
      output_tokens: aiResult.usage?.outputTokens ?? 0,
      cached_tokens: aiResult.usage?.cachedTokens ?? 0,
      cost_usd: aiResult.usage?.costUsd ?? 0,
      latency_ms: aiResult.latencyMs ?? 0,
      metadata: { submissionId: submission.id, review: aiResult.output },
      completed_at: new Date(),
    },
  });

  return {
    runId: saved.id,
    submissionId: submission.id,
    articleId: article.id,
    provider: saved.provider,
    model: saved.model,
    costUsd: Number(saved.cost_usd ?? 0),
    createdAt: saved.created_at.toISOString(),
    review: aiResult.output,
  };
};
