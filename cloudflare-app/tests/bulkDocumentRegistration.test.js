import assert from "node:assert/strict";
import test from "node:test";
import { createSessionCookie } from "../src/auth.js";
import { createDocument, createDocumentsBulk, validateDocumentsBulk } from "../src/domains/documents/index.js";
import { getDocumentSnapshotExport } from "../src/domains/snapshots/index.js";
import worker from "../src/index.js";
import { parseBulkDocumentClipboard } from "../src/views/clientScript/bulkRegistration.js";
import { actorFixture } from "./helpers/fixtures.js";
import { createMigratedDatabase } from "./helpers/migratedDatabase.js";
import { sqliteD1 } from "./helpers/sqliteD1.js";

const ORIGIN = "https://archive.example.com";
const PATH = "/documents/new/bulk";

test("엑셀 셀은 머리글 순서와 식별자·날짜를 보존하고 모호한 범위를 거부한다", () => {
  const mapped = parseBulkDocumentClipboard('\uFEFF제/개정일\t문서명\t개정번호\t문서번호\r\n2026. 1. 9.\t"배치\t기록"\t00\t001-01\r\n');
  assert.deepEqual(mapped.rows, [{
    documentNumber: "001-01", revisionNumber: "00", documentName: "배치\t기록", revisionDate: "2026-01-09"
  }]);
  assert.equal(parseBulkDocumentClipboard('A-1\t01\t시험 "보고서"\t2026-11-29').rows[0].documentName, '시험 "보고서"');
  assert.match(parseBulkDocumentClipboard("A-1\t01\t시험 보고서").error, /네 열/);
  assert.match(parseBulkDocumentClipboard("문서번호\t개정번호\t문서명\t제·개정일").error, /머리글 아래/);
});

test("문서 등록 권한으로 50건을 저장하고 같은 요청을 재시도하면 기존 결과를 돌려준다", async (context) => {
  const { database, env, row } = await fixture(context);
  const access = await addAccount(database, env, "register@example.com", 1);
  const page = await worker.fetch(new Request(ORIGIN + PATH, { headers: { Cookie: access.cookie } }), env);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /aria-current="page">여러 건 등록/);
  assert.match(html, /name="csrf_token"/);
  const data = Array.from({ length: 50 }, (_, index) => ({
    ...row("BULK-WEB-" + String(index).padStart(2, "0")), ...(index === 1 ? { rackFace: "B", note: "행별 보관 위치" } : {})
  }));
  const preview = await post(env, access, PATH + "/validate", data);
  assert.equal(preview.status, 200);
  const review = await preview.json();
  assert.equal(review.documents.length, 50);
  assert.match(review.documents[1].location, /-2번 랙/);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM documents WHERE document_number LIKE 'BULK-WEB-%'").get().count, 0);

  const overLimit = await post(env, access, PATH + "/validate", [...data, row("BULK-WEB-50")]);
  assert.equal(overLimit.status, 422);
  assert.match((await overLimit.json()).error, /50건 이하/);

  const submissionId = crypto.randomUUID();
  const responses = await Promise.all([
    post(env, access, PATH, data, submissionId),
    post(env, access, PATH, data, submissionId)
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  const results = await Promise.all(responses.map((response) => response.json()));
  assert.equal(results[0].documents.length, 50);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0].documents.map((document) => document.documentNumber), data.map((item) => item.documentNumber));
  const count = (sql) => database.prepare(sql).get().count;
  assert.equal(count("SELECT COUNT(*) AS count FROM documents WHERE document_number LIKE 'BULK-WEB-%' AND sync_state = 'current' AND status = 'active'"), 50);
  assert.equal(count("SELECT COUNT(*) AS count FROM document_audit_logs WHERE document_number LIKE 'BULK-WEB-%' AND action = 'create'"), 50);
  assert.equal(count("SELECT COUNT(*) AS count FROM system_audit_logs WHERE entity_type = 'document_registration'"), 1);
  assert.equal(count(`SELECT COUNT(*) AS count FROM search_projection_documents
    WHERE document_id IN (SELECT id FROM documents WHERE document_number LIKE 'BULK-WEB-%')`), 50);
  const exported = await getDocumentSnapshotExport(env, actorFixture());
  assert.equal(exported.documents.filter((document) => document.documentNumber.startsWith("BULK-WEB-")).length, 50);

  const changed = await post(env, access, PATH, [row("BULK-WEB-CHANGED")], submissionId);
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /이미 처리한/);

  const invalid = await post(env, access, PATH + "/validate", [
    row("bulk-web-00"), row("REPEATED"), row("repeated"), { ...row("INCOMPLETE"), revisionDate: "" }
  ]);
  assert.equal(invalid.status, 422);
  assert.deepEqual((await invalid.json()).errors.map(({ row: position, field, existingDocumentId }) => [
    position, field, existingDocumentId || null
  ]), [[1, "documentNumber", results[0].documents[0].id], [2, "documentNumber", null], [3, "documentNumber", null], [4, "revisionDate", null]]);
});

test("검토와 저장 사이에 두 번째 문서가 먼저 등록되면 묶음 전체를 되돌린다", async (context) => {
  const { database, env, row } = await fixture(context);
  const rows = [row("BULK-RACE-1"), row("BULK-RACE-2")];
  assert.equal((await validateDocumentsBulk(env, rows)).ok, true);
  let concurrentId;
  const result = await createDocumentsBulk({
    DB: {
      prepare: env.DB.prepare,
      async batch(statements) {
        concurrentId = await createDocument(env, rows[1], actorFixture({ userId: 18 }));
        return env.DB.batch(statements);
      }
    }
  }, rows, crypto.randomUUID(), actorFixture());
  assert.equal(result.ok, false);
  assert.equal(result.conflict, true);
  assert.equal(result.errors[0].row, 2);
  assert.equal(result.errors[0].existingDocumentId, concurrentId);
  assert.equal(database.prepare("SELECT id FROM documents WHERE document_number = 'BULK-RACE-1'").get(), undefined);
  assert.equal(database.prepare("SELECT id FROM document_audit_logs WHERE document_number = 'BULK-RACE-1'").get(), undefined);
  assert.equal(database.prepare("SELECT id FROM system_audit_logs WHERE entity_type = 'document_registration'").get(), undefined);
});

test("등록 권한과 CSRF가 검토 및 저장에도 적용된다", async (context) => {
  const { database, env, row } = await fixture(context);
  const access = await addAccount(database, env, "register@example.com", 1);
  const viewer = await addAccount(database, env, "viewer@example.com", 0);
  const demo = await addAccount(database, env, "demo@example.com", 0, "demo_readonly");
  const demoPreview = await worker.fetch(new Request(ORIGIN + "/documents/new", { headers: { Cookie: demo.cookie } }), env);
  assert.equal(demoPreview.status, 200);
  assert.doesNotMatch(await demoPreview.text(), /href="\/documents\/new\/bulk"/);
  const rows = [row("BULK-AUTH")];
  for (const account of [viewer, demo]) {
    const page = await worker.fetch(new Request(ORIGIN + PATH, { headers: { Cookie: account.cookie } }), env);
    assert.equal(page.status, 403);
    assert.equal((await post(env, account, PATH + "/validate", rows)).status, 403);
    assert.equal((await post(env, account, PATH, rows, crypto.randomUUID())).status, 403);
  }
  assert.equal((await post(env, { ...access, csrf: "" }, PATH, rows, crypto.randomUUID())).status, 403);
  assert.equal(database.prepare("SELECT id FROM documents WHERE document_number = 'BULK-AUTH'").get(), undefined);
});

async function fixture(context) {
  const database = await createMigratedDatabase();
  context.after(() => database.close());
  const env = { DB: sqliteD1(database), SESSION_SECRET: "bulk-registration-test-session-secret" };
  const categoryId = database.prepare("SELECT id FROM categories WHERE is_active = 1 LIMIT 1").get().id;
  const rackSlotId = database.prepare(`SELECT rs.id FROM rack_slots rs JOIN racks r ON r.id = rs.rack_id
    WHERE rs.is_active = 1 AND r.is_active = 1 AND r.is_single_sided = 0 LIMIT 1`).get().id;
  const tagId = database.prepare("SELECT id FROM tags WHERE is_active = 1 LIMIT 1").get().id;
  const row = (documentNumber) => ({
    documentNumber, revisionNumber: "00", documentName: "등록 시험 문서 " + documentNumber,
    revisionDate: "2026-11-29", disposalDueYear: "2031", categoryId, rackSlotId, rackFace: "A", tagIds: [tagId], note: ""
  });
  return { database, env, row };
}

async function addAccount(database, env, username, manage, accessMode = "standard") {
  database.prepare(`
    INSERT INTO app_users (
      username, display_name, password_salt, password_hash, status, role, must_change_password,
      security_review_required, session_epoch, role_template_key, can_manage_documents, access_mode
    ) VALUES (?, '검증 계정', 'salt', 'hash', 'approved', 'User', 0, 0, 0, 'viewer', ?, ?)
  `).run(username, manage, accessMode);
  const signed = await createSessionCookie({ username, displayName: "검증 계정", role: "User", sessionEpoch: 0 }, env, false);
  const cookie = signed.split(";", 1)[0];
  const token = cookie.slice(cookie.indexOf("=") + 1).split(".", 1)[0];
  return { cookie, csrf: JSON.parse(Buffer.from(token, "base64url").toString("utf8")).csrfToken };
}

function post(env, access, path, rows, submissionId = "") {
  return worker.fetch(new Request(ORIGIN + path, {
    method: "POST",
    headers: { Cookie: access.cookie, Origin: ORIGIN },
    body: new URLSearchParams({ csrf_token: access.csrf, rows: JSON.stringify(rows), submissionId })
  }), env);
}
