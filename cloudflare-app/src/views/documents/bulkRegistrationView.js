import { DOCUMENT_FIELD_LIMITS } from "../../domains/documents/index.js";
import { FREE_TIER_BUDGET } from "../../freeTierBudget.js";
import { escapeHtml } from "../../ui/html/escape.js";
import { locationPicker, locationPickerScript } from "../documentLocationPicker.js";
import { option, page, pageHead } from "../layout.js";

export function documentRegistrationTabs(current) {
  return `<nav class="workspace-tabs" aria-label="문서 등록 방식">
    <a href="/documents/new"${current === "single" ? ' aria-current="page"' : ""}>한 건 등록</a>
    <a href="/documents/new/bulk"${current === "bulk" ? ' aria-current="page"' : ""}>여러 건 등록</a>
  </nav>`;
}

export function bulkDocumentRegistrationPage({ session, categories, tags, slots }) {
  const max = FREE_TIER_BUDGET.bulkDocumentCreateMaxItems;
  const categoryOptions = categories.map((category) => option(category.id, category.name)).join("");
  return page("여러 건 등록", `
    ${pageHead({ title: "문서 등록" })}
    ${documentRegistrationTabs("bulk")}
    <noscript><p class="alert neutral">여러 건을 입력하려면 브라우저에서 자바스크립트를 켜 주세요.</p></noscript>
    <div data-bulk-registration data-max-items="${max}" hidden>
      <form method="post" action="/documents/new/bulk" data-bulk-form novalidate>
        <p class="alert info" data-bulk-status role="status" hidden></p>
        <div class="form-error-summary" data-bulk-errors role="alert" tabindex="-1" hidden></div>
        <div data-bulk-edit class="bulk-registration-stage">
          <section class="panel" aria-labelledby="bulk-common-heading">
            <div class="section-title"><h2 id="bulk-common-heading">공통값</h2></div>
            <div class="bulk-registration-common">
              <label>대분류<select data-bulk-common-category><option value="">대분류 선택</option>${categoryOptions}</select></label>
              <div class="bulk-registration-common-location">
                <span id="bulk-common-location-label">보관 위치</span>
                <button type="button" class="button secondary" data-bulk-common-location aria-haspopup="dialog"
                  aria-labelledby="bulk-common-location-label bulk-common-location-value"><span id="bulk-common-location-value">위치 선택</span></button>
              </div>
              <label>폐기 예정 연도<input type="number" min="1900" max="9999" step="1" data-bulk-common-year></label>
            </div>
          </section>

          <section class="panel" aria-labelledby="bulk-rows-heading">
            <div class="section-title"><h2 id="bulk-rows-heading">등록할 문서</h2></div>
            <details class="bulk-registration-paste" data-bulk-paste>
              <summary>엑셀 붙여넣기</summary>
              <label>복사한 셀
                <textarea rows="3" data-bulk-paste-text aria-describedby="bulk-paste-help"></textarea>
              </label>
              <p id="bulk-paste-help" class="muted">문서번호, 개정번호, 문서명, 제·개정일 순서로 복사해 주세요. 네 열의 머리글이 있으면 열 이름을 읽어요.</p>
              <p class="field-error" role="alert" data-bulk-paste-error hidden></p>
              <button type="button" class="button secondary" data-bulk-paste-apply>입력표에 추가</button>
            </details>
            <div class="bulk-registration-columns" aria-hidden="true">
              <span>행</span><span>문서번호</span><span>개정번호</span><span>문서명</span><span>제·개정일</span>
            </div>
            <ol class="bulk-registration-rows" data-bulk-rows></ol>
            <div class="bulk-registration-actions bulk-registration-input-actions">
              <button type="button" class="button secondary" data-bulk-add-row>+ 행 추가</button>
              <p class="muted" data-bulk-count aria-live="polite">최대 ${max}건</p>
              <button type="submit" class="primary" data-bulk-review>등록 내용 확인</button>
            </div>
          </section>
        </div>

        <section class="panel" data-bulk-review-panel hidden aria-labelledby="bulk-review-heading">
          <div class="section-title"><h2 id="bulk-review-heading" tabindex="-1">등록 내용 확인</h2></div>
          <ol class="bulk-registration-results" data-bulk-preview></ol>
          <div class="bulk-registration-actions">
            <button type="button" class="button secondary" data-bulk-back>입력 수정</button>
            <button type="button" class="primary" data-bulk-commit>등록하기</button>
          </div>
        </section>

        <section class="panel" data-bulk-result hidden aria-labelledby="bulk-result-heading">
          <div class="section-title"><h2 id="bulk-result-heading" tabindex="-1"></h2></div>
          <ul class="bulk-registration-results" data-bulk-created></ul>
          <div class="bulk-registration-actions">
            <a class="button secondary" href="/app">문서 검색</a>
            <a class="button primary" href="/documents/new/bulk">다음 묶음 등록</a>
          </div>
        </section>
      </form>

      <template data-bulk-row-template>
        <li class="bulk-registration-row" data-bulk-row>
          <div class="bulk-registration-fields">
            <span class="bulk-registration-row-number" data-bulk-row-number></span>
            ${rowField("documentNumber", "문서번호", DOCUMENT_FIELD_LIMITS.documentNumber, ' class="mono"')}
            ${rowField("revisionNumber", "개정번호", DOCUMENT_FIELD_LIMITS.revisionNumber)}
            ${rowField("documentName", "문서명", DOCUMENT_FIELD_LIMITS.documentName)}
            ${rowField("revisionDate", "제·개정일", 20, ' placeholder="YYYY-MM-DD"')}
          </div>
          <div class="bulk-registration-row-meta">
            <p class="muted" data-bulk-row-summary></p>
            <div class="button-group">
              <button type="button" class="button secondary sm" data-bulk-row-details aria-haspopup="dialog">세부 정보</button>
              <button type="button" class="button secondary sm" data-bulk-remove-row>행 삭제</button>
            </div>
          </div>
          <ul class="bulk-registration-row-errors" data-bulk-row-errors hidden></ul>
        </li>
      </template>

      <dialog class="bulk-registration-dialog" data-bulk-dialog aria-labelledby="bulk-dialog-heading">
        <form method="dialog" novalidate>
          <h2 id="bulk-dialog-heading"></h2>
          <div data-bulk-detail-fields class="bulk-registration-detail-fields">
            <label>대분류<select data-bulk-row-category><option value="">공통 대분류 사용</option>${categoryOptions}</select></label>
            <label>폐기 예정 연도<input type="number" min="1900" max="9999" step="1" data-bulk-row-year placeholder="공통 연도 사용"></label>
            <label class="check-item"><input type="checkbox" data-bulk-inherit-location>공통 위치 사용</label>
          </div>
          <div data-document-location-picker>
            ${locationPicker(slots, "")}
            <label>보관 면<select name="rackFace" data-rack-face>${option("A", "1면", "A")}${option("B", "2면", "A")}</select></label>
          </div>
          <p class="field-error" role="alert" data-bulk-location-error hidden></p>
          <div data-bulk-extra-fields class="bulk-registration-detail-fields">
            ${tags.length ? `<label>태그 검색<input type="search" data-bulk-tag-search></label>
              <fieldset class="check-grid form-tags bulk-registration-tags"><legend>태그</legend>
                ${tags.map((tag) => `<label class="check-item" data-bulk-tag-option><input type="checkbox" value="${Number(tag.id)}" data-bulk-row-tag><span>${escapeHtml(tag.name)}</span></label>`).join("")}
              </fieldset>` : ""}
            <label>비고<textarea rows="3" maxlength="${DOCUMENT_FIELD_LIMITS.note}" data-bulk-row-note></textarea></label>
          </div>
          <div class="bulk-registration-actions">
            <button type="button" class="button secondary" data-bulk-dialog-close>닫기</button>
            <button type="submit" class="primary">적용</button>
          </div>
        </form>
      </dialog>
    </div>
    ${locationPickerScript({ scoped: true })}
  `, session);
}

function rowField(name, label, max, attributes = "") {
  return `<label><span>${label}</span><input type="text" data-bulk-field="${name}" maxlength="${max}"${attributes}></label>`;
}
