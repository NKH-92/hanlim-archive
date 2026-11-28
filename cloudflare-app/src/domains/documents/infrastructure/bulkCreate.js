import { FREE_TIER_BUDGET } from "../../../freeTierBudget.js";
import { createBatchPlan } from "../../../platform/d1/batchPlan.js";
import { exactChangeCountAssertionSql, isExpectedChangeAbort } from "../../../platform/d1/expectedChange.js";
import { executeMutationBatch } from "../../../platform/d1/requestGateway.js";
import { clean } from "../../../shared/text/normalize.js";
import { auditActorSnapshot } from "../../identity/index.js";
import { locationLabel } from "../../racks/index.js";
import { MAX_DOCUMENT_TAGS } from "../domain/limits.js";
import { collectDocumentFieldErrors } from "../domain/validation.js";
import { getDocumentCapacity, isDocumentCapacityError } from "./capacity.js";
import { createDocumentAuditStatement } from "./mutations.js";

const SUBMISSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RECEIPT_WHERE = `entity_type = 'document_registration' AND action = 'create'
  AND entity_id = ? AND actor_user_id = ?`;

// 미리보기와 실제 INSERT가 같은 기준정보·중복 조건을 사용한다.
// 제외된 문서도 단건 등록과 같은 기준으로 검사하며 입력 건수만큼 대장을 반복 조회하지 않는다.
const CHECK_ROWS_SQL = `
  WITH input AS (
    SELECT CAST(key AS INTEGER) + 1 AS row_number,
      json_extract(value, '$.documentNumber') AS document_number,
      json_extract(value, '$.revisionNumber') AS revision_number,
      json_extract(value, '$.documentName') AS document_name,
      json_extract(value, '$.revisionDate') AS revision_date,
      json_extract(value, '$.disposalDueYear') AS disposal_due_year,
      json_extract(value, '$.categoryId') AS category_id,
      json_extract(value, '$.rackSlotId') AS rack_slot_id,
      json_extract(value, '$.rackFace') AS rack_face,
      json_extract(value, '$.tagIds') AS tag_ids,
      json_extract(value, '$.note') AS note
    FROM json_each(?)
  ),
  identities AS MATERIALIZED (
    SELECT UPPER(document_number) AS number_key, UPPER(revision_number) AS revision_key, COUNT(*) AS occurrences
    FROM input
    GROUP BY 1, 2
  ),
  duplicates AS (
    SELECT UPPER(document_number) AS number_key, UPPER(revision_number) AS revision_key,
      COALESCE(
        MAX(CASE WHEN sync_state = 'current' AND status = 'active' THEN id END),
        MAX(CASE WHEN sync_state = 'current' THEN id END),
        MAX(id)
      ) AS existing_id
    FROM documents
    WHERE (UPPER(document_number), UPPER(revision_number)) IN (
      SELECT number_key, revision_key FROM identities
    )
    GROUP BY 1, 2
  ),
  checked AS (
    SELECT input.*, i.occurrences, duplicates.existing_id,
      c.id AS active_category_id, c.name AS category_name, r.id AS active_rack_id,
      r.zone_number, r.rack_number, r.is_single_sided, rs.column_number, rs.shelf_number,
      EXISTS (
        SELECT 1 FROM json_each(input.tag_ids) AS tag
        LEFT JOIN tags t ON t.id = tag.value AND t.is_active = 1
        WHERE t.id IS NULL
      ) AS invalid_tags
    FROM input
    JOIN identities i ON i.number_key = UPPER(input.document_number) AND i.revision_key = UPPER(input.revision_number)
    LEFT JOIN duplicates ON duplicates.number_key = i.number_key AND duplicates.revision_key = i.revision_key
    LEFT JOIN categories c ON c.id = input.category_id AND c.is_active = 1
    LEFT JOIN rack_slots rs ON rs.id = input.rack_slot_id AND rs.is_active = 1
    LEFT JOIN racks r ON r.id = rs.rack_id AND r.is_active = 1
  )
`;

function normalizeBulkRows(input) {
  const max = FREE_TIER_BUDGET.bulkDocumentCreateMaxItems;
  if (!Array.isArray(input) || !input.length || input.length > max) {
    return { error: `등록할 문서를 1건 이상 ${max}건 이하로 입력해 주세요.` };
  }
  if (input.some((row) => !row || Array.isArray(row) || typeof row !== "object")) {
    return { error: "문서 입력을 확인하지 못했어요. 표를 확인한 뒤 다시 시도해 주세요." };
  }
  return {
    rows: input.map((row) => {
      const year = textValue(row.disposalDueYear);
      const tagIds = row.tagIds ?? [];
      return {
        documentNumber: textValue(row.documentNumber),
        revisionNumber: textValue(row.revisionNumber),
        documentName: textValue(row.documentName),
        revisionDate: textValue(row.revisionDate),
        disposalDueYear: year && Number.isInteger(Number(year)) ? String(Number(year)) : year,
        categoryId: positiveId(row.categoryId),
        rackSlotId: positiveId(row.rackSlotId),
        rackFace: textValue(row.rackFace),
        tagIds: Array.isArray(tagIds) ? [...new Set(tagIds.map(positiveId))].sort((a, b) => a - b) : [0],
        note: textValue(row.note)
      };
    })
  };
}

function textValue(value) {
  return typeof value === "string" ? clean(value) : "";
}

function positiveId(value) {
  const id = typeof value === "string" || typeof value === "number" ? Number(value) : 0;
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

async function checkRows(env, rows, encoded) {
  const [checks, capacity] = await Promise.all([
    env.DB.prepare(`
      ${CHECK_ROWS_SQL}
      SELECT checked.*, (
        SELECT json_group_array(t.name) FROM json_each(checked.tag_ids) AS tag
        JOIN tags t ON t.id = tag.value AND t.is_active = 1
      ) AS tag_names
      FROM checked ORDER BY row_number
    `).bind(encoded).all(),
    getDocumentCapacity(env)
  ]);
  const errors = [];
  const preview = (checks.results ?? []).map((check) => {
    const row = rows[Number(check.row_number) - 1];
    const fields = collectDocumentFieldErrors(row);
    if (!check.active_category_id) fields.categoryId ||= "사용 중인 대분류를 선택해 주세요.";
    if (!check.active_rack_id) fields.rackSlotId ||= "사용 중인 보관 위치를 선택해 주세요.";
    if (Number(check.is_single_sided) === 1 && row.rackFace === "B") fields.rackFace = "단면 랙은 1면을 선택해 주세요.";
    if (row.tagIds.length > MAX_DOCUMENT_TAGS) fields.tagIds = `태그는 최대 ${MAX_DOCUMENT_TAGS}개까지 선택해 주세요.`;
    else if (check.invalid_tags) fields.tagIds = "사용 중인 태그를 선택해 주세요.";
    const existingDocumentId = Number(check.existing_id);
    const duplicate = existingDocumentId && !fields.documentNumber && !fields.revisionNumber;
    if (duplicate) fields.documentNumber = "문서번호와 개정번호가 이미 등록되어 있어요.";
    else if (check.occurrences > 1 && !fields.documentNumber && !fields.revisionNumber) {
      fields.documentNumber = "입력한 목록에 같은 문서번호와 개정번호가 있어요.";
    }
    for (const [field, message] of Object.entries(fields)) {
      errors.push({ row: Number(check.row_number), field, message,
        ...(field === "documentNumber" && duplicate ? { existingDocumentId } : {}) });
    }
    return {
      documentNumber: row.documentNumber, revisionNumber: row.revisionNumber,
      documentName: row.documentName, revisionDate: row.revisionDate, disposalDueYear: Number(row.disposalDueYear),
      categoryName: check.category_name, location: locationLabel(check),
      tags: JSON.parse(check.tag_names || "[]"), note: row.note
    };
  });
  const error = rows.length > capacity.remainingCount
    ? `현재 대장에는 ${capacity.remainingCount.toLocaleString("ko-KR")}건을 더 등록할 수 있어요. 등록할 문서 수를 줄여 주세요.`
    : "";
  return errors.length || error ? { ok: false, errors, error } : { ok: true, documents: preview };
}

export async function validateDocumentsBulk(env, input) {
  const { rows, error } = normalizeBulkRows(input);
  return error ? { ok: false, error } : checkRows(env, rows, JSON.stringify(rows));
}

export async function createDocumentsBulk(env, input, submissionId, actor) {
  const { rows, error } = normalizeBulkRows(input);
  const actorInfo = auditActorSnapshot(actor);
  if (error) return { ok: false, error };
  if (!SUBMISSION_ID.test(submissionId) || !actorInfo.userId) {
    return { ok: false, error: "등록 내용을 다시 확인한 뒤 등록해 주세요." };
  }

  const encoded = JSON.stringify(rows);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(encoded));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const readResult = () => readReceipt(env, submissionId, actorInfo.userId, rows, fingerprint);
  const replay = await readResult();
  if (replay) return replay;

  const validation = await checkRows(env, rows, encoded);
  if (!validation.ok) return await readResult() || { ...validation, conflict: true };

  try {
    await executeMutationBatch(env, bulkCreatePlan(env, rows.length, encoded, submissionId, fingerprint, actor, actorInfo));
  } catch (cause) {
    const committed = await readResult();
    if (committed) return committed;
    if (String(cause?.message).includes("BOOTSTRAP_APPLY_IN_PROGRESS")) {
      return { ok: false, conflict: true, error: "대장을 처음 반영하고 있어요. 작업이 끝난 뒤 다시 등록해 주세요." };
    }
    if (!isExpectedChangeAbort(cause) && !isDocumentCapacityError(cause)) throw cause;
    const latest = await checkRows(env, rows, encoded);
    return latest.ok
      ? { ok: false, conflict: true, error: "등록 조건이 바뀌었어요. 등록 내용을 다시 확인해 주세요." }
      : { ...latest, conflict: true };
  }

  const saved = await readResult();
  if (!saved?.ok) throw new Error("여러 건 등록 감사 결과를 찾지 못했습니다.");
  return { ...saved, replayed: false };
}

async function readReceipt(env, submissionId, actorId, rows, fingerprint) {
  const receipt = await env.DB.prepare(`
    SELECT details_json FROM system_audit_logs WHERE ${RECEIPT_WHERE}
    ORDER BY created_at DESC LIMIT 1
  `).bind(submissionId, actorId).first();
  if (!receipt) return null;
  const saved = JSON.parse(receipt.details_json || "{}");
  if (saved.fingerprint !== fingerprint || saved.documentIds?.length !== rows.length) {
    return { ok: false, conflict: true, error: "이미 처리한 등록 요청이에요. 새로 등록할 문서의 내용을 다시 확인해 주세요." };
  }
  return {
    ok: true, replayed: true,
    documents: rows.map((row, index) => ({
      id: Number(saved.documentIds[index]),
      documentNumber: row.documentNumber, revisionNumber: row.revisionNumber, documentName: row.documentName
    }))
  };
}

function bulkCreatePlan(env, count, encoded, submissionId, fingerprint, actor, actorInfo) {
  const prefix = `TEMP-${crypto.randomUUID()}:`;
  const storageCodes = "SELECT ? || key FROM json_each(?)";
  const changes = (expected) => env.DB.prepare(exactChangeCountAssertionSql("?")).bind(expected);
  return createBatchPlan("documents.bulk-create").withBudget(8)
    .step("documents.insert", env.DB.prepare(`
      ${CHECK_ROWS_SQL}
      INSERT INTO documents (
        storage_code, category_id, document_number, revision_number, document_name, revision_date,
        disposal_due_year, rack_slot_id, rack_face, note
      )
      SELECT ? || (row_number - 1), category_id, document_number, revision_number, document_name, revision_date,
        CAST(disposal_due_year AS INTEGER), rack_slot_id, rack_face, NULLIF(note, '')
      FROM checked
      WHERE occurrences = 1 AND existing_id IS NULL AND active_category_id IS NOT NULL AND active_rack_id IS NOT NULL
        AND (is_single_sided = 0 OR rack_face = 'A') AND NOT invalid_tags
        AND NOT EXISTS (SELECT 1 FROM system_audit_logs WHERE ${RECEIPT_WHERE})
      ORDER BY row_number
    `).bind(encoded, prefix, submissionId, actorInfo.userId), { guard: "unique-identity-and-active-references" })
    .step("documents.insert.count", changes(count))
    .step("documents.tags.attach", env.DB.prepare(`
      INSERT INTO document_tags (document_id, tag_id)
      SELECT d.id, tag.value
      FROM json_each(?) AS row
      JOIN documents d ON d.storage_code = ? || row.key
      CROSS JOIN json_each(row.value, '$.tagIds') AS tag
    `).bind(encoded, prefix), { guard: "temporary-storage-code" })
    .step("documents.audit.create",
      createDocumentAuditStatement(env, actor, actor.role, `d.storage_code IN (${storageCodes})`, [prefix, encoded]),
      { guard: "temporary-storage-code", auditEventId: "document.create" })
    .step("documents.audit.count", changes(count))
    .step("submission.audit.create", env.DB.prepare(`
      INSERT INTO system_audit_logs (
        entity_type, entity_id, entity_reference, action, actor_user_id, actor_username_snapshot,
        actor_display_name_snapshot, actor_permissions_snapshot, summary, details_json
      )
      SELECT 'document_registration', ?, ?, 'create', ?, ?, ?, ?, '문서 여러 건 등록',
        json_object('fingerprint', ?, 'documentIds', json_group_array(id))
      FROM (
        SELECT d.id FROM json_each(?) AS row
        JOIN documents d ON d.storage_code = ? || row.key
        ORDER BY CAST(row.key AS INTEGER)
      )
    `).bind(submissionId, `${count}건`, actorInfo.userId, actorInfo.username, actorInfo.displayName,
      JSON.stringify(actorInfo.permissions), fingerprint, encoded, prefix),
    { guard: "temporary-storage-code", auditEventId: "system.document_registration.create" })
    .step("documents.storage-code.finalize", env.DB.prepare(`
      UPDATE documents SET storage_code = 'ARC-' || printf('%06d', id), updated_at = CURRENT_TIMESTAMP
      WHERE storage_code IN (${storageCodes})
    `).bind(prefix, encoded), { guard: "temporary-storage-code" })
    .step("documents.finalize.count", changes(count));
}
