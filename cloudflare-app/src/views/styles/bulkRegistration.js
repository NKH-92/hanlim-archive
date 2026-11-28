export function bulkRegistrationStyles() {
  return `
    [data-bulk-registration] { min-width: 0; }
    [data-bulk-form] > .alert, [data-bulk-form] > .form-error-summary { margin: 0 0 var(--sp-4); }
    .bulk-registration-stage, .bulk-registration-detail-fields { display: grid; gap: var(--sp-4); }
    .bulk-registration-common { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.65fr) minmax(0, .8fr); align-items: start; gap: var(--sp-3); }
    .bulk-registration-common-location { display: grid; gap: var(--sp-1); font-weight: 600; }
    .bulk-registration-common-location > .button { justify-content: flex-start; text-align: left; white-space: normal; overflow-wrap: anywhere; }
    .bulk-registration-paste { margin: 0 0 var(--sp-4); }
    .bulk-registration-paste > summary { width: fit-content; min-height: var(--control-height); padding: var(--sp-2) 0; color: var(--primary); font-weight: 600; cursor: pointer; }
    .bulk-registration-paste[open] > :not(summary) { margin: 0 0 var(--sp-2); }
    .bulk-registration-paste textarea { width: 100%; }
    .bulk-registration-columns, .bulk-registration-fields { display: grid; grid-template-columns: var(--control-height) minmax(0, 1fr) minmax(0, .65fr) minmax(0, 1.8fr) minmax(0, .9fr); gap: var(--sp-2); align-items: center; }
    .bulk-registration-columns { color: var(--gray-600); font-size: var(--text-meta); font-weight: 600; padding-block: var(--sp-2); border-bottom: 1px solid var(--line); }
    .bulk-registration-columns > :first-child, .bulk-registration-row-number { text-align: center; }
    .bulk-registration-rows, .bulk-registration-results { list-style: none; margin: 0; padding: 0; }
    .bulk-registration-row { display: grid; gap: var(--sp-2); padding: var(--sp-3) 0; border-bottom: 1px solid var(--gray-100); }
    .bulk-registration-row-number { font-variant-numeric: tabular-nums; color: var(--gray-700); }
    .bulk-registration-fields label, .bulk-registration-fields input { min-width: 0; width: 100%; }
    .bulk-registration-row-meta { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); padding-inline-start: calc(var(--control-height) + var(--sp-2)); }
    .bulk-registration-row-meta > p { margin: 0; font-size: var(--text-meta); overflow-wrap: anywhere; }
    .bulk-registration-row-meta .button-group { flex-wrap: nowrap; }
    .bulk-registration-row-errors { display: grid; gap: var(--sp-1); margin: 0 0 0 calc(var(--control-height) + var(--sp-2)); padding-inline-start: var(--sp-4); }
    .bulk-registration-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--sp-2); }
    .bulk-registration-actions > p { margin: 0 auto 0 0; font-variant-numeric: tabular-nums; }
    .bulk-registration-input-actions { padding-top: var(--sp-3); }
    .bulk-registration-results > li { display: grid; gap: var(--sp-1); padding: var(--sp-3) 0; border-bottom: 1px solid var(--gray-100); overflow-wrap: anywhere; }
    .bulk-registration-results > li > p { margin: 0; }
    .bulk-registration-results + .bulk-registration-actions { margin-top: var(--sp-4); }
    .bulk-registration-dialog { width: min(720px, calc(100vw - var(--sp-6))); max-height: calc(100dvh - var(--sp-6)); padding: var(--sp-6); overflow: auto; border: 1px solid var(--line); border-radius: var(--r-xl); background: var(--surface); color: var(--gray-900); }
    .bulk-registration-dialog::backdrop { background: var(--scrim); }
    .bulk-registration-dialog form { display: grid; gap: var(--sp-4); }
    .bulk-registration-dialog h2 { margin: 0; }
    .bulk-registration-tags { max-height: 12rem; overflow: auto; }
    @media (min-width: 761px) {
      .bulk-registration-fields label > span { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    }
    @media (max-width: 760px) {
      .bulk-registration-common, .bulk-registration-fields { grid-template-columns: minmax(0, 1fr); }
      .bulk-registration-columns { display: none; }
      .bulk-registration-row { padding-block: var(--sp-4); }
      .bulk-registration-row-number { text-align: left; font-weight: 600; }
      .bulk-registration-row-meta { display: grid; padding-inline-start: 0; }
      .bulk-registration-row-errors { margin-inline-start: 0; }
      .bulk-registration-dialog { padding: var(--sp-4); }
      .bulk-registration-dialog .location-picker-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .bulk-registration-input-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .bulk-registration-input-actions > p { grid-column: 1 / -1; grid-row: 1; }
    }
  `;
}
