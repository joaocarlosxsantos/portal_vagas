import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const JOB_UUID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  searchJobsForUser: vi.fn(),
  getJobDetailForUser: vi.fn(),
  updateUserJobStatusForUser: vi.fn(),
  listUserJobActionsForUser: vi.fn(),
}));

vi.mock("@/services/jobs/search", () => ({
  searchJobsForUser: mocks.searchJobsForUser,
}));

vi.mock("@/services/jobs/detail", () => ({
  getJobDetailForUser: mocks.getJobDetailForUser,
}));

vi.mock("@/services/jobs/actions", () => ({
  updateUserJobStatusForUser: mocks.updateUserJobStatusForUser,
  listUserJobActionsForUser: mocks.listUserJobActionsForUser,
}));

import { NotFoundError } from "@/lib/errors";
import { handleMcpJsonRpcRequest } from "@/services/mcp/server";

describe("MCP Server (handleMcpJsonRpcRequest)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("handles initialize with protocolVersion 2025-03-26 and capabilities", async () => {
    const res = await handleMcpJsonRpcRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      USER_UUID
    );

    expect(res).toEqual({
      kind: "response",
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "radardev-mcp",
            version: "1.0.0",
          },
        },
      },
    });
  });

  it("handles notifications/initialized without id as notification", async () => {
    const res = await handleMcpJsonRpcRequest(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      USER_UUID
    );
    expect(res).toEqual({ kind: "notification" });
  });

  it("handles ping", async () => {
    const res = await handleMcpJsonRpcRequest(
      { jsonrpc: "2.0", id: "p1", method: "ping" },
      USER_UUID
    );
    expect(res).toEqual({
      kind: "response",
      status: 200,
      body: { jsonrpc: "2.0", id: "p1", result: {} },
    });
  });

  it("lists all 4 required tools with valid inputSchema", async () => {
    const res = await handleMcpJsonRpcRequest(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      USER_UUID
    );

    expect(res.kind).toBe("response");
    if (res.kind !== "response" || !("result" in res.body)) return;

    const tools = (
      res.body.result as {
        tools: Array<{ name: string; inputSchema: { type: string } }>;
      }
    ).tools;

    expect(tools.map((t) => t.name)).toEqual([
      "search_jobs",
      "get_job",
      "mark_applied",
      "list_my_applications",
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("executes search_jobs scoped to userId", async () => {
    const payload = {
      items: [{ id: JOB_UUID, title: "Senior TS", descriptionText: "Full desc" }],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-11T15:00:00.000Z",
      sourceFreshness: [],
    };
    mocks.searchJobsForUser.mockResolvedValueOnce(payload);

    const res = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "search_jobs",
          arguments: {
            q: "typescript",
            workMode: ["remote"],
            seniority: ["senior"],
            limit: 10,
          },
        },
      },
      USER_UUID
    );

    expect(mocks.searchJobsForUser).toHaveBeenCalledWith(
      USER_UUID,
      expect.objectContaining({
        q: "typescript",
        workModes: ["remote"],
        seniorities: ["senior"],
        limit: 10,
      }),
      undefined
    );
    expect(res.kind).toBe("response");
    if (res.kind !== "response" || !("result" in res.body)) return;
    expect((res.body.result as { isError: boolean }).isError).toBe(false);
    expect(
      (res.body.result as { structuredContent: unknown }).structuredContent
    ).toEqual(payload);
  });

  it("executes get_job, mark_applied, and list_my_applications", async () => {
    mocks.getJobDetailForUser.mockResolvedValueOnce({
      job: { id: JOB_UUID, title: "Backend", descriptionText: "Full" },
    });
    mocks.updateUserJobStatusForUser.mockResolvedValueOnce({
      action: { jobId: JOB_UUID, status: "applied" },
    });
    mocks.listUserJobActionsForUser.mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-11T15:00:00.000Z",
    });

    const rDetail = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_job", arguments: { id: JOB_UUID } },
      },
      USER_UUID
    );
    const rMark = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "mark_applied", arguments: { id: JOB_UUID } },
      },
      USER_UUID
    );
    const rList = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "list_my_applications",
          arguments: { status: "applied", limit: 5 },
        },
      },
      USER_UUID
    );

    expect(mocks.getJobDetailForUser).toHaveBeenCalledWith(
      USER_UUID,
      JOB_UUID,
      undefined
    );
    expect(mocks.updateUserJobStatusForUser).toHaveBeenCalledWith(
      USER_UUID,
      JOB_UUID,
      "applied",
      undefined
    );
    expect(mocks.listUserJobActionsForUser).toHaveBeenCalledWith(
      USER_UUID,
      expect.objectContaining({ status: "applied", limit: 5 }),
      undefined
    );

    for (const r of [rDetail, rMark, rList]) {
      expect(r.kind).toBe("response");
      if (r.kind === "response" && "result" in r.body) {
        expect((r.body.result as { isError: boolean }).isError).toBe(false);
      }
    }
  });

  it("rejects invalid Zod arguments with -32602", async () => {
    const res = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "search_jobs",
          arguments: { limit: 999, extraField: true },
        },
      },
      USER_UUID
    );

    expect(res.kind).toBe("response");
    if (res.kind !== "response" || !("error" in res.body)) return;
    expect(res.body.error.code).toBe(-32602);
  });

  it("returns isError: true when a tool throws AppError or unexpected error", async () => {
    mocks.getJobDetailForUser.mockRejectedValueOnce(
      new NotFoundError("Vaga não encontrada.")
    );

    const res = await handleMcpJsonRpcRequest(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: { name: "get_job", arguments: { id: JOB_UUID } },
      },
      USER_UUID
    );

    expect(res).toEqual({
      kind: "response",
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: 8,
        result: {
          content: [{ type: "text", text: "Vaga não encontrada." }],
          isError: true,
        },
      },
    });
  });

  it("returns -32601 for unknown methods", async () => {
    const res = await handleMcpJsonRpcRequest(
      { jsonrpc: "2.0", id: 9, method: "unknown/method" },
      USER_UUID
    );

    expect(res.kind).toBe("response");
    if (res.kind !== "response" || !("error" in res.body)) return;
    expect(res.body.error.code).toBe(-32601);
  });
});
