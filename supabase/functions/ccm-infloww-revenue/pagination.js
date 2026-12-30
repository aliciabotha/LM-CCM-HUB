// Phase 8B strict, fail-closed provider pagination. Field aliases are provisional
// until both live endpoint shapes have been confirmed by the administrator.
const LIST_FIELDS = ['list', 'items', 'records', 'rows', 'results', 'result', 'transactions', 'refunds', 'entries'];
const MORE_FIELDS = ['hasMore', 'has_more', 'more'];
const CURSOR_FIELDS = ['cursor', 'next_cursor', 'nextCursor', 'nextPage', 'next_page', 'next'];
const CONTAINER_FIELDS = ['data', 'result', 'pagination', 'pageInfo', 'page_info', 'meta', 'paging'];
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (x, k) => Object.prototype.hasOwnProperty.call(x, k);
const opaque = x => typeof x === 'string' && x.trim().length > 0;

function containers(payload) {
  if (!object(payload)) return [];
  const nodes = [{ value: payload, path: '' }];
  for (let i = 0; i < nodes.length; i++) {
    const {value, path} = nodes[i];
    if (path.split('.').filter(Boolean).length >= 2) continue;
    for (const key of CONTAINER_FIELDS) {
      if (object(value[key])) nodes.push({value: value[key], path: path ? path + '.' + key : key});
    }
  }
  return nodes;
}
function fields(payload, names) {
  return containers(payload).flatMap(({value, path}) =>
    names.filter(key => has(value, key)).map(key => ({field: path ? path + '.' + key : key, value: value[key]})));
}
export function extractList(payload) {
  const matches = Array.isArray(payload)
    ? [{field: '(root array)', value: payload}]
    : fields(payload, LIST_FIELDS).filter(x => Array.isArray(x.value));
  // More than one list candidate is ambiguous, even if both lists happen to be empty.
  if (matches.length !== 1) return {list: [], listField: null, issue: matches.length ? 'ambiguous_list' : 'missing_list'};
  const {field, value} = matches[0];
  if (!value.every(object)) return {list: [], listField: field, issue: 'invalid_records'};
  return {list: value, listField: field, issue: null};
}

export function parsePagination(payload, requestedCursor = null) {
  const flags = fields(payload, MORE_FIELDS);
  const cursors = fields(payload, CURSOR_FIELDS);
  const moreField = flags[0]?.field ?? null;
  const cursorField = cursors[0]?.field ?? null;
  const base = {moreField, cursorField};
  const partial = (indeterminate, hasMore = null) => ({...base, hasMore, nextCursor: null, indeterminate});
  const list = extractList(payload);
  if (list.issue) return partial(list.issue);
  if (!flags.length) return partial('more_flag');
  if (flags.some(x => typeof x.value !== 'boolean')) return partial('invalid_more_flag');
  const hasMore = flags[0].value;
  if (flags.some(x => x.value !== hasMore)) return partial('conflicting_more_flags');
  const present = cursors.filter(x => x.value !== null && x.value !== undefined);
  // Null/absent is allowed only when the provider explicitly reports an end.
  if (present.some(x => !opaque(x.value))) return partial('invalid_cursor', hasMore);
  if (present.length && cursors.some(x => x.value == null)) return partial('conflicting_cursors', hasMore);
  if (present.some(x => x.value !== present[0].value)) return partial('conflicting_cursors', hasMore);
  if (!hasMore && present.length) return partial('contradictory_end');
  if (hasMore && !present.length) return partial('cursor', true);
  const nextCursor = hasMore ? present[0].value : null;
  if (hasMore && nextCursor === requestedCursor) return partial('repeated_cursor', true);
  return {...base, hasMore, nextCursor, indeterminate: null};
}

const reasons = {
  missing_list: 'The provider record list was not recognised.',
  ambiguous_list: 'The response contains multiple candidate record lists.',
  invalid_records: 'The provider list contains a malformed record.',
  more_flag: 'The provider did not explicitly report whether more pages exist.',
  invalid_more_flag: 'A provider more-pages flag is not a boolean.',
  conflicting_more_flags: 'Provider more-pages flags disagree.',
  cursor: 'The provider reports more pages without a continuation cursor.',
  invalid_cursor: 'A continuation cursor is not a non-empty opaque string.',
  conflicting_cursors: 'Provider continuation cursor fields disagree.',
  contradictory_end: 'The provider reports the end of pagination but also supplies a continuation cursor.',
  repeated_cursor: 'The provider returned the same continuation cursor as the request.',
  refund_unavailable: 'The provider refund endpoint is unavailable for this account.'
};
export function paginationReason(issue) { return issue ? (reasons[issue] ?? 'Provider pagination is indeterminate.') : null; }

export function describeStructure(payload) {
  const {list, listField, issue} = extractList(payload);
  const page = parsePagination(payload);
  const nodes = containers(payload);
  const map = Object.fromEntries(nodes.filter(n => n.path).map(n => [n.path, Object.keys(n.value).sort()]));
  return {
    top_level_keys: object(payload) ? Object.keys(payload).sort() : [],
    containers: map,
    list_field: listField,
    list_length: list.length,
    list_issue: issue,
    first_record_keys: list[0] ? Object.keys(list[0]).sort() : [],
    pagination: {
      more_field: page.moreField,
      cursor_field: page.cursorField,
      has_more_resolved: page.indeterminate ? 'indeterminate' : page.hasMore,
      indeterminate_reason: page.indeterminate
    }
  };
}
