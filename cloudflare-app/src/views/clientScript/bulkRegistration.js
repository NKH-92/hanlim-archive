import { parseDelimitedRows } from "../../shared/csv/parser.js";

export function parseBulkDocumentClipboard(text, splitRows = parseDelimitedRows) {
  let cells;
  try {
    cells = splitRows(text.replace(/^\uFEFF/, ""), "\t").filter((row) => row.some((cell) => cell.trim()));
  } catch {
    return { error: "붙여넣은 셀의 따옴표를 확인한 뒤 다시 복사해 주세요." };
  }
  if (!cells.length) return { error: "엑셀에서 문서가 들어 있는 셀을 복사해 붙여넣어 주세요." };
  const headers = new Map([
    ["문서번호", "documentNumber"], ["개정번호", "revisionNumber"], ["문서명", "documentName"],
    ["제·개정일", "revisionDate"], ["제/개정일", "revisionDate"]
  ]);
  let keys = ["documentNumber", "revisionNumber", "documentName", "revisionDate"];
  const matched = cells[0].map((cell) => headers.get(cell.trim()));
  if (matched.filter(Boolean).length >= 2) {
    if (matched.length !== keys.length || matched.includes(undefined) || new Set(matched).size !== keys.length) {
      return { error: "문서번호, 개정번호, 문서명, 제·개정일 머리글을 한 번씩 포함해 주세요." };
    }
    keys = matched;
    cells.shift();
  }
  if (!cells.length) return { error: "머리글 아래에 등록할 문서 행을 포함해 주세요." };
  if (cells.some((row) => row.length !== keys.length)) {
    return { error: "문서번호, 개정번호, 문서명, 제·개정일에 해당하는 네 열을 복사해 주세요." };
  }
  return {
    rows: cells.map((row) => {
      const values = Object.fromEntries(keys.map((key, index) => [key, row[index].trim().replace(/[\r\n]+/g, " ")]));
      const date = /^(\d{4})([./-])\s*(\d{1,2})\s*\2\s*(\d{1,2})\.?$/.exec(values.revisionDate);
      if (date) values.revisionDate = date[1] + "-" + date[3].padStart(2, "0") + "-" + date[4].padStart(2, "0");
      return values;
    })
  };
}

export function bulkRegistrationScript() {
  return `(${initBulkRegistration.toString()})(${parseBulkDocumentClipboard.toString()}, ${parseDelimitedRows.toString()});`;
}

function initBulkRegistration(parseClipboard, splitRows) {
  const root = document.querySelector("[data-bulk-registration]");
  if (!root) return;
  const find = (name, scope = root) => scope.querySelector("[data-bulk-" + name + "]");
  const max = Number(root.dataset.maxItems);
  const form = find("form");
  const edit = find("edit");
  const preview = find("review-panel");
  const result = find("result");
  const commonCategory = find("common-category");
  const commonYear = find("common-year");
  const commonLocationButton = find("common-location");
  const rows = find("rows");
  const rowTemplate = find("row-template");
  const addButton = find("add-row");
  const reviewButton = find("review");
  const commitButton = find("commit");
  const status = find("status");
  const errorBox = find("errors");
  const rowDetails = new WeakMap();
  let commonLocation = null;
  let rowSequence = 0;
  let checked = null;
  let pending = false;
  let saved = false;

  function rowElements() {
    return Array.from(rows.children);
  }

  function addRow(values = {}) {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.rowId = String(++rowSequence);
    rowDetails.set(row, { categoryId: "", disposalDueYear: "", location: null, tagIds: [], note: "" });
    row.querySelectorAll("[data-bulk-field]").forEach((input) => {
      input.value = values[input.dataset.bulkField] || "";
    });
    rows.append(row);
    return row;
  }

  function enteredRows() {
    return rowElements().flatMap((row) => {
      const fields = Array.from(row.querySelectorAll("[data-bulk-field]"));
      const values = Object.fromEntries(fields.map((input) => [input.dataset.bulkField, input.value.trim()]));
      const detail = rowDetails.get(row);
      if (!Object.values(values).some(Boolean) && !hasDetails(detail)) return [];
      const location = detail.location || commonLocation;
      return [{
        row, values: {
          ...values, categoryId: detail.categoryId || commonCategory.value,
          disposalDueYear: detail.disposalDueYear || commonYear.value,
          rackSlotId: location?.rackSlotId || "", rackFace: location?.rackFace || "",
          tagIds: detail.tagIds, note: detail.note
        }
      }];
    });
  }

  function hasDetails(detail) {
    return Boolean(detail.categoryId || detail.disposalDueYear || detail.location || detail.tagIds.length || detail.note);
  }

  function updateRows() {
    commonLocationButton.firstElementChild.textContent = locationName(commonLocation) || "위치 선택";
    rowElements().forEach((row, index) => {
      const number = index + 1;
      const detail = rowDetails.get(row);
      find("row-number", row).textContent = String(number);
      find("row-details", row).setAttribute("aria-label", number + "행 세부 정보");
      find("remove-row", row).setAttribute("aria-label", number + "행 삭제");
      const category = categoryNames.get(detail.categoryId || commonCategory.value);
      const location = locationName(detail.location || commonLocation);
      const year = detail.disposalDueYear || commonYear.value;
      find("row-summary", row).textContent = [
        category, location, year && year + "년 폐기 예정",
        detail.tagIds.length ? "태그 " + detail.tagIds.length + "개" : "", detail.note && "비고 입력됨"
      ].filter(Boolean).join(" · ");
    });
    updateActions();
  }

  function updateActions() {
    const count = enteredRows().length;
    find("count").textContent = count ? count + "건 입력 · 최대 " + max + "건" : "최대 " + max + "건";
    addButton.disabled = pending || rows.children.length >= max;
    reviewButton.disabled = pending || !count;
    commitButton.disabled = pending;
  }

  rows.addEventListener("input", updateActions);
  rows.addEventListener("click", (event) => {
    const row = event.target.closest("[data-bulk-row]");
    if (!row) return;
    if (event.target.closest("[data-bulk-row-details]")) openDetails(row);
    if (event.target.closest("[data-bulk-remove-row]")) {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      const target = next || addRow();
      clearErrors();
      updateRows();
      target.querySelector("input").focus();
    }
  });
  addButton.addEventListener("click", () => {
    const row = addRow();
    updateRows();
    row.querySelector("input").focus();
  });
  commonCategory.addEventListener("change", updateRows);
  commonYear.addEventListener("input", updateRows);

  const paste = find("paste");
  const pasteText = find("paste-text");
  const pasteError = find("paste-error");
  paste.addEventListener("toggle", () => {
    if (paste.open) pasteText.focus();
  });
  find("paste-apply").addEventListener("click", () => {
    const initialBlank = rows.children.length === 1 && !enteredRows().length;
    const clipboard = parseClipboard(pasteText.value, splitRows);
    const total = rows.children.length - Number(initialBlank) + (clipboard.rows?.length || 0);
    const error = clipboard.error || (total > max ? "한 번에 " + max + "건까지 입력할 수 있어요. 복사 범위를 줄여 주세요." : "");
    pasteError.textContent = error;
    pasteError.hidden = !error;
    if (error) {
      pasteText.focus();
      return;
    }
    if (initialBlank) rows.replaceChildren();
    const added = clipboard.rows.map(addRow);
    pasteText.value = "";
    paste.open = false;
    updateRows();
    added[0].querySelector("input").focus();
  });

  const dialog = find("dialog");
  const dialogForm = dialog.querySelector("form");
  const picker = dialog.querySelector("[data-document-location-picker]");
  const slot = picker.querySelector('[name="rackSlotId"]');
  const face = picker.querySelector("[data-rack-face]");
  const inheritLocation = find("inherit-location");
  const rowCategory = find("row-category");
  const rowYear = find("row-year");
  const tagSearch = find("tag-search");
  const tags = Array.from(dialog.querySelectorAll("[data-bulk-row-tag]"));
  const rowNote = find("row-note");
  const locationError = find("location-error");
  const slotData = new Map(Array.from(slot.options, (option) => [option.value, option.dataset]));
  const categoryNames = new Map(Array.from(commonCategory.options).filter((option) => option.value).map((option) => [option.value, option.textContent]));
  let dialogRow;

  function locationName(location) {
    const label = location && slotData.get(location.rackSlotId);
    if (!label) return "";
    const rack = label.rackNumber + (label.singleSided === "1" ? "" : location.rackFace === "B" ? "-2" : "-1");
    return label.zone + "구역 / " + rack + "번 랙 / " + label.column + "열 / " + label.shelf + "선반";
  }

  function openDetails(row) {
    dialogRow = row;
    const detail = row && rowDetails.get(row);
    const location = detail?.location || commonLocation;
    dialog.querySelector("h2").textContent = row ? find("row-number", row).textContent + "행 세부 정보" : "공통 보관 위치";
    find("detail-fields").hidden = !row;
    find("extra-fields").hidden = !row;
    inheritLocation.checked = !detail?.location;
    picker.hidden = Boolean(row) && inheritLocation.checked;
    rowCategory.value = detail?.categoryId || "";
    rowYear.value = detail?.disposalDueYear || "";
    rowNote.value = detail?.note || "";
    tags.forEach((tag) => { tag.checked = Boolean(detail?.tagIds.includes(Number(tag.value))); });
    if (tagSearch) {
      tagSearch.value = "";
      filterTags();
    }
    slot.value = location?.rackSlotId || "";
    face.value = location?.rackFace || "A";
    slot.dispatchEvent(new Event("hanlim:location-reset"));
    locationError.hidden = true;
    dialog.showModal();
  }

  function filterTags() {
    const query = tagSearch.value.trim().toLowerCase();
    tags.forEach((tag) => {
      const label = tag.closest("[data-bulk-tag-option]");
      label.hidden = !label.textContent.toLowerCase().includes(query);
    });
  }

  commonLocationButton.addEventListener("click", () => openDetails(null));
  tagSearch?.addEventListener("input", filterTags);
  inheritLocation.addEventListener("change", () => {
    picker.hidden = inheritLocation.checked;
    locationError.hidden = true;
  });
  find("dialog-close").addEventListener("click", () => dialog.close());
  dialogForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!picker.hidden && !slot.value) {
      locationError.textContent = "구역, 랙, 면, 열, 선반을 선택해 주세요.";
      locationError.hidden = false;
      (picker.querySelector("#field-locationZone") || picker.querySelector("select"))?.focus();
      return;
    }
    const location = picker.hidden ? null : { rackSlotId: slot.value, rackFace: face.value };
    if (dialogRow) {
      rowDetails.set(dialogRow, {
        categoryId: rowCategory.value, disposalDueYear: rowYear.value, location,
        tagIds: tags.filter((tag) => tag.checked).map((tag) => Number(tag.value)), note: rowNote.value.trim()
      });
    } else {
      commonLocation = location;
    }
    dialog.close();
    updateRows();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending || edit.hidden) return;
    const entries = enteredRows();
    clearErrors();
    if (!entries.length) return;
    const reply = await send("/documents/new/bulk/validate", entries, "", "등록 내용을 확인하고 있어요…");
    if (!reply?.ok) {
      showErrors(reply || { error: "입력 내용을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, entries);
      return;
    }
    checked = { entries, id: crypto.randomUUID() };
    renderDocuments(find("preview"), reply.documents, false);
    commitButton.textContent = entries.length + "건 등록하기";
    edit.hidden = true;
    preview.hidden = false;
    preview.querySelector("h2").focus();
  });

  find("back").addEventListener("click", () => {
    checked = null;
    clearErrors();
    preview.hidden = true;
    edit.hidden = false;
    reviewButton.focus();
  });

  commitButton.addEventListener("click", async () => {
    if (pending || !checked) return;
    const { entries, id } = checked;
    clearErrors();
    const reply = await send(form.action, entries, id, "문서를 등록하고 있어요…");
    if (!reply) {
      showErrors({ error: "등록 결과를 확인하지 못했어요. 같은 요청의 결과를 다시 확인해 주세요." }, entries);
      commitButton.textContent = "등록 결과 다시 확인";
      return;
    }
    if (!reply.ok) {
      checked = null;
      preview.hidden = true;
      edit.hidden = false;
      showErrors(reply, entries);
      return;
    }
    saved = true;
    checked = null;
    renderDocuments(find("created"), reply.documents, true);
    preview.hidden = true;
    result.hidden = false;
    const heading = result.querySelector("h2");
    heading.textContent = reply.documents.length + "건을 등록했어요";
    heading.focus();
  });

  async function send(url, entries, submissionId, message) {
    pending = true;
    edit.inert = true;
    preview.inert = true;
    updateActions();
    form.setAttribute("aria-busy", "true");
    status.textContent = message;
    status.hidden = false;
    const data = new FormData();
    data.set("csrf_token", form.elements.namedItem("csrf_token")?.value || "");
    data.set("rows", JSON.stringify(entries.map((item) => item.values)));
    if (submissionId) data.set("submissionId", submissionId);
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 30000);
    try {
      const response = await fetch(url, { method: "POST", body: data, credentials: "same-origin", signal: abort.signal });
      if (response.redirected || response.status >= 500) return null;
      return await response.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      form.removeAttribute("aria-busy");
      status.hidden = true;
      edit.inert = false;
      preview.inert = false;
      pending = false;
      updateActions();
    }
  }

  function clearErrors() {
    errorBox.hidden = true;
    errorBox.replaceChildren();
    rowElements().forEach((row) => {
      const list = find("row-errors", row);
      list.hidden = true;
      list.replaceChildren();
      row.querySelectorAll("[aria-invalid]").forEach((element) => {
        element.removeAttribute("aria-invalid");
        element.removeAttribute("aria-describedby");
      });
    });
  }

  function showErrors(reply, entries) {
    const affected = new Set();
    let first;
    for (const [index, error] of (reply.errors || []).entries()) {
      const row = entries[error.row - 1]?.row;
      if (!row) continue;
      const list = find("row-errors", row);
      const detail = textElement("li", error.message, "field-error");
      detail.id = "bulk-error-" + row.dataset.rowId + "-" + index;
      if (error.existingDocumentId) {
        const link = textElement("a", "기존 문서 보기");
        link.href = "/documents/" + Number(error.existingDocumentId);
        link.target = "_blank";
        link.rel = "noopener";
        detail.append(" ", link);
      }
      const field = Array.from(row.querySelectorAll("[data-bulk-field]")).find((input) => input.dataset.bulkField === error.field)
        || find("row-details", row);
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), detail.id].filter(Boolean).join(" "));
      list.append(detail);
      list.hidden = false;
      affected.add(row);
      first ||= field;
    }
    if (reply.error) errorBox.append(textElement("p", reply.error));
    if (affected.size) errorBox.append(textElement("p", affected.size + "개 행에 확인할 항목이 있어요."));
    errorBox.hidden = false;
    (first || errorBox).focus();
  }

  function renderDocuments(container, documents, created) {
    const items = documents.map((item) => {
      const row = document.createElement("li");
      const title = textElement(created ? "a" : "strong", item.documentName);
      if (created) title.href = "/documents/" + Number(item.id);
      row.append(title, textElement("p", item.documentNumber + " / " + item.revisionNumber, "mono muted"));
      if (!created) {
        row.append(
          textElement("p", item.location),
          textElement("p", [item.categoryName, item.revisionDate, item.disposalDueYear + "년 폐기 예정"].join(" · "), "muted")
        );
        if (item.tags.length) row.append(textElement("p", "태그 " + item.tags.join(", "), "muted"));
        if (item.note) row.append(textElement("p", item.note, "muted"));
      }
      return row;
    });
    container.replaceChildren(...items);
  }

  function textElement(tag, value, className = "") {
    const element = document.createElement(tag);
    element.textContent = value;
    element.className = className;
    return element;
  }

  window.addEventListener("beforeunload", (event) => {
    if (saved || !(pending || enteredRows().length || commonCategory.value || commonYear.value || commonLocation || pasteText.value)) return;
    event.preventDefault();
    event.returnValue = "";
  });
  addRow();
  updateRows();
  root.hidden = false;
}
