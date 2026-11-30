/**
 * Worker tests for POST /api/contact (origin check, honeypot, closed recipient
 * routing, HTML vs JSON replies) and oversized root asset streaming (ETag 304,
 * HEAD Content-Length, multi-part concatenation).
 */
import { describe, expect, test } from "bun:test";

import worker from "./index";

type WorkerEnv = Parameters<typeof worker.fetch>[1];

interface SentMail {
  from: { email: string; name?: string };
  replyTo?: string;
  subject: string;
  text?: string;
  to: string[] | string;
}

function contactEnv(shouldFail = false) {
  const sent: SentMail[] = [],
    // oxlint-disable-next-line eslint/sort-vars -- env closes over sent
    env = {
      ASSETS: {
        fetch: () =>
          Promise.resolve(new Response("not found", { status: 404 })),
      },
      CONTACT_EMAIL: {
        send: (msg: SentMail) => {
          if (shouldFail) {
            return Promise.reject(new Error("smtp down"));
          }
          sent.push(msg);
          return Promise.resolve({ messageId: "msg-1" });
        },
      },
    } as unknown as WorkerEnv;
  return { env, sent };
}

function postJson(
  payload: Record<string, unknown>,
  headers: Record<string, string> = {}
): Request {
  return new Request("https://digest.law/api/contact", {
    body: JSON.stringify(payload),
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      origin: "https://digest.law",
      ...headers,
    },
    method: "POST",
  });
}

describe("POST /api/contact", () => {
  test("rejects non-POST methods with 405 and Allow: POST", async () => {
    const { env } = contactEnv(),
      htmlResponse = await worker.fetch(
        new Request("https://digest.law/api/contact"),
        env
      ),
      jsonResponse = await worker.fetch(
        new Request("https://digest.law/api/contact", {
          headers: { accept: "application/json" },
        }),
        env
      );
    expect(jsonResponse.status).toBe(405);
    expect(jsonResponse.headers.get("allow")).toBe("POST");
    expect(htmlResponse.status).toBe(405);
    expect(htmlResponse.headers.get("allow")).toBe("POST");
  });

  test("rejects cross-origin submissions with 403", async () => {
    const { env, sent } = contactEnv(),
      response = await worker.fetch(
        postJson(
          {
            consent: true,
            email: "lawyer@example.org",
            message: "Typo on line 4.",
            name: "Jane Roe",
            topic: "correction",
          },
          { origin: "https://evil.example" }
        ),
        env
      );
    expect(response.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  test("silently drops honeypot submissions with 200 and sends no mail", async () => {
    const { env, sent } = contactEnv(),
      response = await worker.fetch(
        postJson({
          consent: true,
          email: "bot@example.org",
          message: "Buy links",
          name: "Bot",
          topic: "other",
          website: "https://spam.example",
        }),
        env
      );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, routedTo: [] });
    expect(sent).toHaveLength(0);
  });

  test("routes valid submissions strictly to committee recipients", async () => {
    const { env, sent } = contactEnv(),
      response = await worker.fetch(
        postJson({
          consent: true,
          email: "clerk@court.gov",
          message: "Citation check on waiver of jury trial.",
          name: "Alex\u0007 Clerk",
          topic: "correction",
        }),
        env
      );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(await response.json()).toEqual({
      ok: true,
      routedTo: ["arthur@digest.law", "carolina@digest.law"],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toEqual(["arthur@digest.law", "carolina@digest.law"]);
    expect(sent[0]?.replyTo).toBe("clerk@court.gov");
    expect(sent[0]?.subject).toBe(
      "[digest.law] Correction to a digest — Alex  Clerk"
    );
  });

  test("supports URL-encoded form submissions without JS and returns HTML", async () => {
    const { env, sent } = contactEnv(),
      form = new URLSearchParams({
        consent: "on",
        email: "scholar@edu.example",
        message: "Question on SKOS dump.",
        name: "Dr. Smith",
        topic: "research",
      }),
      response = await worker.fetch(
        new Request("https://digest.law/api/contact", {
          body: form.toString(),
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: "https://digest.law",
          },
          method: "POST",
        }),
        env
      );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("arthur@digest.law");
    expect(sent[0]?.to).toEqual(["arthur@digest.law"]);
  });

  test("rejects unknown topics, missing consent, or invalid emails with 400", async () => {
    const { env, sent } = contactEnv();
    for (const bad of [
      {
        consent: true,
        email: "a@b.co",
        message: "hi",
        name: "A",
        topic: "attacker@evil.org",
      },
      {
        consent: false,
        email: "a@b.co",
        message: "hi",
        name: "A",
        topic: "other",
      },
      {
        consent: true,
        email: "not-an-email",
        message: "hi",
        name: "A",
        topic: "other",
      },
    ]) {
      const response = await worker.fetch(postJson(bad), env);
      expect(response.status).toBe(400);
    }
    expect(sent).toHaveLength(0);
  });

  test("returns 502 when the email binding fails", async () => {
    const { env } = contactEnv(true),
      response = await worker.fetch(
        postJson({
          consent: true,
          email: "a@b.co",
          message: "Hello",
          name: "Reader",
          topic: "other",
        }),
        env
      );
    expect(response.status).toBe(502);
  });
});

describe("oversized root asset streaming", () => {
  const parts: Record<string, string> = {
    "/skos.jsonld.part-000": '{"@context":',
    "/skos.jsonld.part-001": '"https://www.w3.org/2004/02/skos/core#"}',
  };

  function oversizeEnv(): WorkerEnv {
    return {
      ASSETS: {
        fetch: (req: Request) => {
          const body = parts[new URL(req.url).pathname];
          return Promise.resolve(
            body
              ? new Response(body, { status: 200 })
              : new Response("missing", { status: 404 })
          );
        },
      },
      OVERSIZE_ASSETS: {
        "/skos.jsonld": {
          contentType: "application/ld+json; charset=utf-8",
          etag: '"abc123"',
          parts: ["/skos.jsonld.part-000", "/skos.jsonld.part-001"],
          size: 52,
        },
      },
    } as unknown as WorkerEnv;
  }

  test("concatenates parts in order and sets ETag and Content-Type", async () => {
    const response = await worker.fetch(
      new Request("https://digest.law/skos.jsonld"),
      oversizeEnv()
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/ld+json; charset=utf-8"
    );
    expect(response.headers.get("etag")).toBe('"abc123"');
    expect(await response.text()).toBe(
      '{"@context":"https://www.w3.org/2004/02/skos/core#"}'
    );
  });

  test("answers 304 Not Modified on strong or weak ETag match", async () => {
    for (const tag of ['"abc123"', 'W/"abc123"']) {
      const response = await worker.fetch(
        new Request("https://digest.law/skos.jsonld", {
          headers: { "if-none-match": tag },
        }),
        oversizeEnv()
      );
      expect(response.status).toBe(304);
    }
  });

  test("answers HEAD with Content-Length and empty body", async () => {
    const response = await worker.fetch(
      new Request("https://digest.law/skos.jsonld", { method: "HEAD" }),
      oversizeEnv()
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("52");
    expect(await response.text()).toBe("");
  });
});
