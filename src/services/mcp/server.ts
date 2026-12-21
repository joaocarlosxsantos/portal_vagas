import "server-only";
import { z } from "zod";
import {
  APPLICATION_STATUSES,
  CONTRACT_TYPES,
  SENIORITY_LEVELS,
  WORK_MODES,
} from "@/db/contracts";
import { AppError } from "@/lib/errors";
import { resolveJobLanguage } from "@/lib/job-language";
import type { JobSummaryDto } from "@/services/jobs/dto";
import {
  getJobDetailForUser,
  type JobDetailRouteOptions,
} from "@/services/jobs/detail";
import {
  listUserJobActionsForUser,
  updateUserJobStatusForUser,
  type JobActionsRouteOptions,
} from "@/services/jobs/actions";
import {
  JOB_ACTIONS_KINDS,
  JOB_SORT_OPTIONS,
  MAX_ARRAY_FILTER_ITEMS,
  MAX_CURSOR_LENGTH,
  MAX_JOBS_LIMIT,
  parseJobsSearchQuery,
  parseUserJobActionsQuery,
} from "@/services/jobs/schemas";
import {
  DOCUMENT_KINDS,
  DOCUMENT_LIMITS,
  documentKindSchema,
} from "@/services/documents/schemas";
import {
  getProfileForExternalUser,
  saveDraftForExternalUser,
  scoreJobForExternalUser,
  type McpProfileToolsOptions,
} from "@/services/mcp/profile-tools";
import {
  searchJobsForUser,
  type JobsRouteOptions,
} from "@/services/jobs/search";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export const MCP_SERVER_INFO = {
  name: "radardev-mcp",
  version: "1.0.0",
} as const;

export const MCP_CAPABILITIES = {
  tools: { listChanged: false },
} as const;

export function getMcpServerMetadata() {
  return {
    name: MCP_SERVER_INFO.name,
    version: MCP_SERVER_INFO.version,
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: "streamable-http" as const,
    capabilities: MCP_CAPABILITIES,
  };
}

export type JsonRpcId = string | number | null;

export interface JsonRpcSuccessResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export type McpDispatchResult =
  | { kind: "notification" }
  | { kind: "response"; status: number; body: JsonRpcResponse };

export type McpRuntimeOptions = JobsRouteOptions &
  JobDetailRouteOptions &
  JobActionsRouteOptions &
  McpProfileToolsOptions;

export function jsonRpcSuccess(
  id: JsonRpcId,
  result: unknown
): JsonRpcSuccessResponse {
  return { jsonrpc: "2.0", id, result };
}

export function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  argsSchema: z.ZodTypeAny;
  execute: (
    userId: string,
    args: unknown,
    options?: McpRuntimeOptions
  ) => Promise<unknown>;
}

function defineTool<TSchema extends z.ZodTypeAny>(def: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  argsSchema: TSchema;
  execute: (
    userId: string,
    args: z.infer<TSchema>,
    options?: McpRuntimeOptions
  ) => Promise<unknown>;
}): McpToolDefinition {
  return {
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema,
    argsSchema: def.argsSchema,
    execute: (userId, args, options) =>
      def.execute(userId, args as z.infer<TSchema>, options),
  };
}

const MCP_SEARCH_JOBS_DEFAULT_LIMIT = 10;
const MAX_DESCRIPTION_SNIPPET_LENGTH = 200;

function buildDescriptionSnippet(
  descriptionText: string | null | undefined,
  maxLength = MAX_DESCRIPTION_SNIPPET_LENGTH
): string {
  if (!descriptionText) return "";
  const plain = descriptionText
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength - 3).trimEnd()}...`;
}

function toMcpJobSearchSummary(item: JobSummaryDto) {
  return {
    id: item.id,
    title: item.title,
    company: item.company ?? null,
    descriptionSnippet: buildDescriptionSnippet(item.descriptionText),
    stackTags: item.stackTags ?? [],
    contractType: item.contractType,
    workMode: item.workMode,
    seniority: item.seniority,
    location: item.location ?? null,
    country: item.country ?? null,
    eligibleCountries: item.eligibleCountries ?? [],
    salary: item.salary ?? null,
    publishedAt: item.publishedAt ?? null,
    expiresAt: item.expiresAt ?? null,
    isActive: item.isActive,
    source: item.source,
    externalHost: item.externalHost ?? null,
    externalUrl: item.externalUrl ?? null,
    language: resolveJobLanguage({
      title: item.title,
      descriptionText: item.descriptionText,
      sourceKey: item.source?.key,
    }),
    myAction: item.myAction ?? null,
  };
}

const searchJobsArgsSchema = z
  .object({
    q: z.string().max(200).optional(),
    stack: z.array(z.string().max(64)).max(MAX_ARRAY_FILTER_ITEMS).optional(),
    seniority: z
      .array(z.enum(SENIORITY_LEVELS))
      .max(MAX_ARRAY_FILTER_ITEMS)
      .optional(),
    workMode: z
      .array(z.enum(WORK_MODES))
      .max(MAX_ARRAY_FILTER_ITEMS)
      .optional(),
    contractType: z
      .array(z.enum(CONTRACT_TYPES))
      .max(MAX_ARRAY_FILTER_ITEMS)
      .optional(),
    country: z.string().length(2).optional(),
    location: z.string().max(100).optional(),
    source: z.array(z.string().max(64)).max(MAX_ARRAY_FILTER_ITEMS).optional(),
    salaryMin: z.union([z.number(), z.string().max(20)]).optional(),
    salaryMax: z.union([z.number(), z.string().max(20)]).optional(),
    currency: z.string().length(3).optional(),
    salaryPeriod: z.enum(["hour", "month", "year"]).optional(),
    hasSalary: z.boolean().optional(),
    postedAfter: z.string().max(40).optional(),
    hideApplied: z.boolean().optional(),
    sort: z.enum(JOB_SORT_OPTIONS).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_JOBS_LIMIT)
      .default(MCP_SEARCH_JOBS_DEFAULT_LIMIT),
    cursor: z.string().max(MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

const getJobArgsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

const markAppliedArgsSchema = z
  .object({
    id: z.string().uuid(),
    status: z.enum(APPLICATION_STATUSES).default("applied"),
  })
  .strict();

const listMyApplicationsArgsSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    kind: z.enum(JOB_ACTIONS_KINDS).optional(),
    q: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(MAX_JOBS_LIMIT).optional(),
    cursor: z.string().max(MAX_CURSOR_LENGTH).optional(),
  })
  .strict();

const MAX_MCP_DRAFT_CONTENT_LENGTH = 12_000;
const MAX_MCP_DRAFT_CONTENT_BYTES = 14 * 1024;

const getProfileArgsSchema = z.object({}).strict();

const scoreJobArgsSchema = z
  .object({
    jobId: z.string().uuid(),
  })
  .strict();

const saveDraftArgsSchema = z
  .object({
    jobId: z.string().uuid().nullable(),
    kind: documentKindSchema,
    content: z.string().trim().min(1).max(MAX_MCP_DRAFT_CONTENT_LENGTH),
    title: z.string().trim().min(1).max(DOCUMENT_LIMITS.titleMax).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const bytes = new TextEncoder().encode(val.content).byteLength;
    if (bytes > MAX_MCP_DRAFT_CONTENT_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: "Conteúdo do rascunho excede o limite de 14 KiB.",
        path: ["content"],
      });
    }
  });

function appendArrayParams(
  params: URLSearchParams,
  key: string,
  values?: readonly string[]
) {
  if (!values) return;
  for (const value of values) {
    params.append(key, value);
  }
}

function buildSearchJobsParams(
  args: z.infer<typeof searchJobsArgsSchema>
): URLSearchParams {
  const params = new URLSearchParams();
  if (args.q !== undefined) params.set("q", args.q);
  appendArrayParams(params, "stack", args.stack);
  appendArrayParams(params, "seniority", args.seniority);
  appendArrayParams(params, "work_mode", args.workMode);
  appendArrayParams(params, "contract", args.contractType);
  appendArrayParams(params, "source", args.source);
  if (args.country !== undefined) params.set("country", args.country);
  if (args.location !== undefined) params.set("location", args.location);
  if (args.salaryMin !== undefined) {
    params.set("salary_min", String(args.salaryMin));
  }
  if (args.salaryMax !== undefined) {
    params.set("salary_max", String(args.salaryMax));
  }
  if (args.currency !== undefined) params.set("currency", args.currency);
  if (args.salaryPeriod !== undefined) {
    params.set("salary_period", args.salaryPeriod);
  }
  if (args.hasSalary !== undefined) {
    params.set("has_salary", String(args.hasSalary));
  }
  if (args.postedAfter !== undefined) {
    params.set("posted_after", args.postedAfter);
  }
  if (args.hideApplied !== undefined) {
    params.set("hide_applied", String(args.hideApplied));
  }
  if (args.sort !== undefined) params.set("sort", args.sort);
  if (args.limit !== undefined) params.set("limit", String(args.limit));
  if (args.cursor !== undefined) params.set("cursor", args.cursor);
  return params;
}

const MCP_TOOLS: McpToolDefinition[] = [
  defineTool({
    name: "search_jobs",
    description:
      "Busca vagas ativas no catálogo com filtros (q, stack, seniority, workMode, contractType, country, sort, limit, cursor; padrão limit=10). Retorna resumo enxuto de cada vaga (metadados, salário, fonte, link de candidatura, idioma, estado do usuário, stack e descriptionSnippet de até 200 caracteres), sem a descrição completa. Use get_job(id) para obter a descrição completa.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", maxLength: 200 },
        stack: {
          type: "array",
          items: { type: "string", maxLength: 64 },
          maxItems: MAX_ARRAY_FILTER_ITEMS,
        },
        seniority: {
          type: "array",
          items: { type: "string", enum: [...SENIORITY_LEVELS] },
          maxItems: MAX_ARRAY_FILTER_ITEMS,
        },
        workMode: {
          type: "array",
          items: { type: "string", enum: [...WORK_MODES] },
          maxItems: MAX_ARRAY_FILTER_ITEMS,
        },
        contractType: {
          type: "array",
          items: { type: "string", enum: [...CONTRACT_TYPES] },
          maxItems: MAX_ARRAY_FILTER_ITEMS,
        },
        country: { type: "string", minLength: 2, maxLength: 2 },
        location: { type: "string", maxLength: 100 },
        source: {
          type: "array",
          items: { type: "string", maxLength: 64 },
          maxItems: MAX_ARRAY_FILTER_ITEMS,
        },
        salaryMin: { type: ["number", "string"] },
        salaryMax: { type: ["number", "string"] },
        currency: { type: "string", minLength: 3, maxLength: 3 },
        salaryPeriod: { type: "string", enum: ["hour", "month", "year"] },
        hasSalary: { type: "boolean" },
        postedAfter: { type: "string", maxLength: 40 },
        hideApplied: { type: "boolean" },
        sort: { type: "string", enum: [...JOB_SORT_OPTIONS] },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_JOBS_LIMIT,
          default: MCP_SEARCH_JOBS_DEFAULT_LIMIT,
        },
        cursor: { type: "string", maxLength: MAX_CURSOR_LENGTH },
      },
      additionalProperties: false,
    },
    argsSchema: searchJobsArgsSchema,
    execute: async (userId, args, options) => {
      const filters = parseJobsSearchQuery(buildSearchJobsParams(args));
      const result = await searchJobsForUser(userId, filters, options);
      return {
        ...result,
        items: result.items.map(toMcpJobSearchSummary),
      };
    },
  }),
  defineTool({
    name: "get_job",
    description:
      "Retorna o detalhe completo de uma vaga pelo UUID, incluindo descrição completa, link de candidatura e estado do usuário.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    argsSchema: getJobArgsSchema,
    execute: (userId, args, options) =>
      getJobDetailForUser(userId, args.id, options),
  }),
  defineTool({
    name: "mark_applied",
    description:
      "Atualiza o status de candidatura de uma vaga para o usuário autenticado (padrão: 'applied'). Operação idempotente.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        status: {
          type: "string",
          enum: [...APPLICATION_STATUSES],
          default: "applied",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    argsSchema: markAppliedArgsSchema,
    execute: (userId, args, options) =>
      updateUserJobStatusForUser(userId, args.id, args.status, options),
  }),
  defineTool({
    name: "list_my_applications",
    description:
      "Lista vagas já marcadas/salvas/candidatadas pelo usuário autenticado, com filtro opcional por status, kind, q e paginação por cursor.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...APPLICATION_STATUSES] },
        kind: { type: "string", enum: [...JOB_ACTIONS_KINDS] },
        q: { type: "string", maxLength: 200 },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_JOBS_LIMIT,
          default: 20,
        },
        cursor: { type: "string", maxLength: MAX_CURSOR_LENGTH },
      },
      additionalProperties: false,
    },
    argsSchema: listMyApplicationsArgsSchema,
    execute: (userId, args, options) => {
      const params = new URLSearchParams();
      if (args.status !== undefined) params.set("status", args.status);
      if (args.kind !== undefined) params.set("kind", args.kind);
      if (args.q !== undefined) params.set("q", args.q);
      if (args.limit !== undefined) params.set("limit", String(args.limit));
      if (args.cursor !== undefined) params.set("cursor", args.cursor);
      const filters = parseUserJobActionsQuery(params);
      return listUserJobActionsForUser(userId, filters, options);
    },
  }),
  defineTool({
    name: "get_profile",
    description:
      "Retorna o perfil profissional completo do usuário autenticado (headline, resumo, skills, idiomas, experiências, formação, projetos e certificações).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    argsSchema: getProfileArgsSchema,
    execute: (userId, _args, options) =>
      getProfileForExternalUser(userId, options),
  }),
  defineTool({
    name: "score_job",
    description:
      "Calcula a compatibilidade determinística (0-100) entre o perfil do usuário autenticado e uma vaga pelo jobId, retornando matchedSkills, missingSkills, gaps e fatores.",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", format: "uuid" },
      },
      required: ["jobId"],
      additionalProperties: false,
    },
    argsSchema: scoreJobArgsSchema,
    execute: (userId, args, options) =>
      scoreJobForExternalUser(userId, args.jobId, options),
  }),
  defineTool({
    name: "save_draft",
    description:
      "Salva um rascunho de currículo ('resume') ou carta de apresentação ('cover_letter') para o usuário autenticado. Valida deterministicamente que todas as skills, empresas e cargos citados existem no perfil.",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: ["string", "null"], format: "uuid" },
        kind: { type: "string", enum: [...DOCUMENT_KINDS] },
        content: {
          type: "string",
          minLength: 1,
          maxLength: MAX_MCP_DRAFT_CONTENT_LENGTH,
        },
        title: {
          type: "string",
          minLength: 1,
          maxLength: DOCUMENT_LIMITS.titleMax,
        },
      },
      required: ["jobId", "kind", "content"],
      additionalProperties: false,
    },
    argsSchema: saveDraftArgsSchema,
    execute: (userId, args, options) =>
      saveDraftForExternalUser(userId, args, options),
  }),
];

const TOOLS_BY_NAME = new Map<string, McpToolDefinition>(
  MCP_TOOLS.map((tool) => [tool.name, tool])
);

const rpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
});

const toolCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export async function handleMcpJsonRpcRequest(
  rawBody: unknown,
  userId: string,
  options?: McpRuntimeOptions
): Promise<McpDispatchResult> {
  const parsed = rpcRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const fallbackId =
      rawBody &&
      typeof rawBody === "object" &&
      !Array.isArray(rawBody) &&
      "id" in rawBody &&
      (typeof (rawBody as { id?: unknown }).id === "string" ||
        typeof (rawBody as { id?: unknown }).id === "number" ||
        (rawBody as { id?: unknown }).id === null)
        ? (rawBody as { id: JsonRpcId }).id
        : null;

    return {
      kind: "response",
      status: 400,
      body: jsonRpcError(fallbackId, -32600, "Invalid Request"),
    };
  }

  const { id, method, params } = parsed.data;

  // JSON-RPC 2.0 notification (sem `id`): não retorna corpo; HTTP 202 Accepted.
  if (id === undefined) {
    return { kind: "notification" };
  }

  switch (method) {
    case "initialize": {
      return {
        kind: "response",
        status: 200,
        body: jsonRpcSuccess(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: MCP_CAPABILITIES,
          serverInfo: MCP_SERVER_INFO,
        }),
      };
    }

    case "ping": {
      return {
        kind: "response",
        status: 200,
        body: jsonRpcSuccess(id, {}),
      };
    }

    case "tools/list": {
      return {
        kind: "response",
        status: 200,
        body: jsonRpcSuccess(id, {
          tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        }),
      };
    }

    case "tools/call": {
      const callParams = toolCallParamsSchema.safeParse(params);
      if (!callParams.success) {
        return {
          kind: "response",
          status: 200,
          body: jsonRpcError(id, -32602, "Invalid params"),
        };
      }

      const tool = TOOLS_BY_NAME.get(callParams.data.name);
      if (!tool) {
        return {
          kind: "response",
          status: 200,
          body: jsonRpcError(
            id,
            -32602,
            `Unknown tool: ${callParams.data.name}`
          ),
        };
      }

      const rawArgs = callParams.data.arguments ?? {};
      const validArgs = tool.argsSchema.safeParse(rawArgs);
      if (!validArgs.success) {
        return {
          kind: "response",
          status: 200,
          body: jsonRpcError(id, -32602, "Invalid tool arguments", {
            issues: validArgs.error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          }),
        };
      }

      try {
        const result = await tool.execute(userId, validArgs.data, options);
        return {
          kind: "response",
          status: 200,
          body: jsonRpcSuccess(id, {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError: false,
          }),
        };
      } catch (error) {
        const message =
          error instanceof AppError
            ? error.safeMessage
            : "Erro ao executar ferramenta.";
        return {
          kind: "response",
          status: 200,
          body: jsonRpcSuccess(id, {
            content: [{ type: "text", text: message }],
            isError: true,
          }),
        };
      }
    }

    default: {
      return {
        kind: "response",
        status: 200,
        body: jsonRpcError(id, -32601, `Method not found: ${method}`),
      };
    }
  }
}
