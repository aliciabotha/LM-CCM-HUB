// Phase 8B live validation: pagination-shape resolution for the Infloww provider.
// Pure ESM (no Deno or Node APIs) so the same file is unit-tested by node test scripts
// and imported by the edge function. The provider's paging field names were NOT
// assumed: parsePagination reports which recognised fields it found; when none can be
// found the result is marked indeterminate and the caller MUST treat the page as
// partial — a full page is never silently declared complete.

const LIST_FIELDS = ['list', 'items', 'records', 'rows', 'results', 'result', 'transactions', 'refunds', 'entries'];
const MORE_FIELDS = ['hasMore', 'has_more', 'more'];
const CURSOR_FIELDS = ['cursor', 'next_cursor', 'nextCursor', 'nextPage', 'next_page', 'next'];
// Containers the payload may nest paging fields under, in probe order. The provider's
// own response envelope is only known with certainty after a live `diag` call; these
// candidates cover the common shapes without guessing a single fixed one.
const CONTAINER_FIELDS = ['data', 'result', 'pagination', 'pageInfo', 'page_info', 'meta', 'paging'];

function firstDefined(obj, fields) {
  for (const f of fields) {
    if (obj && Object.prototype.hasOwnProperty.call(obj, f) && obj[f] !== undefined && obj[f] !== null) return { field: f, value: obj[f] };
  }
  return null;
}

// Extracts the record list from a provider payload, checking the top level first and
// then common envelope containers. Returns { list, listField } — list is always an array.
export function extractList(payload) {
  if (Array.isArray(payload)) return { list: payload, listField: '(root array)' };
  const top = firstDefined(payload, LIST_FIELDS);
  if (top && Array.isArray(top.value)) return { list: top.value, listField: top.field };
  for (const c of CONTAINER_FIELDS) {
    const inner = payload && payload[c];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      const nested = firstDefined(inner, LIST_FIELDS);
      if (nested && Array.isArray(nested.value)) return { list: nested.value, listField: c + '.' + nested.field };
    }
  }
  return { list: [], listField: null };
}

// Resolves "more pages?" and the continuation cursor as an opaque string.
// hasMore: true | false | null. null means pagination could NOT be determined from the
// response — the caller must mark the result Partial and say why. The cursor is passed
// through as String(value) untouched; it is never generated or modified.
export function parsePagination(payload) {
  const found = { more: null, cursor: null };
  const probe = obj => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    if (!found.more) {
      const m = firstDefined(obj, MORE_FIELDS);
      if (m && typeof m.value === 'boolean') found.more = m;
    }
    if (!found.cursor) {
      const c = firstDefined(obj, CURSOR_FIELDS);
      if (c && (typeof c.value === 'string' || typeof c.value === 'number')) found.cursor = c;
    }
  };
  probe(payload);
  for (const c of CONTAINER_FIELDS) probe(payload && payload[c]);
  // Two levels deep: e.g. { data: { pagination: { more, next } } } — the paging block
  // may sit inside the response envelope's own container.
  for (const c of CONTAINER_FIELDS) {
    const inner = payload && payload[c];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      for (const c2 of CONTAINER_FIELDS) probe(inner[c2]);
    }
  }

  const hasMore = found.more ? found.more.value : null;
  // A boolean "more" that is false but WITH a cursor present is contradictory — the
  // cursor wins as evidence of another page only when "more" is absent entirely.
  let hasMoreResolved = hasMore;
  if (hasMore === null && found.cursor) hasMoreResolved = true;
  if (hasMoreResolved === true && !found.cursor) {
    // More pages exist but no continuation pointer was provided: partial, never invented.
    return { hasMore: true, nextCursor: null, moreField: found.more ? found.more.field : null, cursorField: null, indeterminate: 'cursor' };
  }
  if (hasMoreResolved === null) {
    return { hasMore: null, nextCursor: null, moreField: null, cursorField: found.cursor ? found.cursor.field : null, indeterminate: 'more_flag' };
  }
  return {
    hasMore: hasMoreResolved,
    nextCursor: found.cursor && hasMoreResolved === true ? String(found.cursor.value) : null,
    moreField: found.more ? found.more.field : null,
    cursorField: found.cursor ? found.cursor.field : null,
    indeterminate: null,
  };
}

// Structural map for the admin-only diag mode: FIELD NAMES ONLY, never values, so no
// provider payload ever reaches the browser through diagnostics.
export function describeStructure(payload) {
  const topKeys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload).sort() : [];
  const containers = {};
  for (const c of CONTAINER_FIELDS) {
    const inner = payload && payload[c];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) containers[c] = Object.keys(inner).sort();
  }
  const { list, listField } = extractList(payload);
  const recordKeys = list.length && list[0] && typeof list[0] === 'object' ? Object.keys(list[0]).sort() : [];
  const page = parsePagination(payload);
  return {
    top_level_keys: topKeys,
    containers,
    list_field: listField,
    list_length: list.length,
    first_record_keys: recordKeys,
    pagination: {
      more_field: page.moreField,
      cursor_field: page.cursorField,
      has_more_resolved: page.hasMore === null ? 'indeterminate' : page.hasMore,
      indeterminate_reason: page.indeterminate,
    },
  };
}
