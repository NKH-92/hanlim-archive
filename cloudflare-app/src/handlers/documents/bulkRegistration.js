import { createDocumentsBulk, loadDocumentFormOptions, validateDocumentsBulk } from "../../domains/documents/index.js";
import { jsonResponse } from "../../platform/http/responses.js";
import { logError } from "../../platform/observability/logger.js";
import { bulkDocumentRegistrationPage } from "../../views/documents/bulkRegistrationView.js";

// 최대 행 수와 가장 긴 한글 문서명·비고를 함께 보내도 여유가 있다.
const MAX_ROWS_BYTES = 512 * 1024;

export async function renderBulkDocumentRegistration(env, session) {
  const options = await loadDocumentFormOptions(env, { activeOnly: true });
  return bulkDocumentRegistrationPage({ session, ...options });
}

export async function handleBulkDocumentRegistration(request, env, session, effects, commit) {
  const form = await request.formData();
  const payload = form.get("rows");
  let rows;
  if (typeof payload === "string" && new TextEncoder().encode(payload).length <= MAX_ROWS_BYTES) {
    try {
      rows = JSON.parse(payload);
    } catch {
      // 요청을 잘못 보낸 경우 입력표에서 다시 시도할 수 있도록 응답한다.
    }
  }
  if (!Array.isArray(rows)) {
    return jsonResponse({ ok: false, error: "입력한 목록을 읽지 못했어요. 표를 확인한 뒤 다시 시도해 주세요." }, { status: 400 });
  }
  const result = commit
    ? await createDocumentsBulk(env, rows, form.get("submissionId"), session)
    : await validateDocumentsBulk(env, rows);
  if (!result.ok) return jsonResponse(result, { status: result.conflict ? 409 : 422 });
  if (commit && !result.replayed && typeof effects.syncSearchDocuments === "function") {
    try {
      await effects.syncSearchDocuments(result.documents.map((document) => document.id));
    } catch (error) {
      // 문서 등록은 확정됐다. 검색 색인은 dirty 행으로 재처리한다.
      logError("documents.bulk-create.search-index-immediate", error, { documentCount: result.documents.length });
    }
  }
  return jsonResponse({ ok: true, documents: result.documents }, { status: commit && !result.replayed ? 201 : 200 });
}
