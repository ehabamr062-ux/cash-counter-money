(() => {
'use strict';
const S = window.AppStorage;
if (!S || window.CashIndexes) return;

const HISTORY_KEY = 'cashCalculatorHistory';
let rawCache = null;
let recordsCache = null;
let indexCache = null;
let searchTextCache = new WeakMap();

const asArray = value => Array.isArray(value) ? value : [];
const profileOf = record => String(record?.profileId || 'default');
const currencyOf = record => String(record?.currencyCode || 'egp').toLowerCase();
const normalizeDate = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
};
const dateOf = record => normalizeDate(record?.simpleDate);
const push = (map, key, record) => {
  const bucket = map.get(key);
  if (bucket) bucket.push(record);
  else map.set(key, [record]);
};

function invalidate() {
  rawCache = null;
  recordsCache = null;
  indexCache = null;
  searchTextCache = new WeakMap();
}

// أي حفظ/حذف للسجل يبطل الفهرس فوراً، فلا تظهر بيانات قديمة بعد تعديل.
const originalSetItem = S.setItem.bind(S);
const originalRemoveItem = S.removeItem.bind(S);
const originalClear = S.clear.bind(S);
S.setItem = (key, value) => {
  originalSetItem(key, value);
  if (key === HISTORY_KEY) invalidate();
};
S.removeItem = key => {
  originalRemoveItem(key);
  if (key === HISTORY_KEY) invalidate();
};
S.clear = () => {
  originalClear();
  invalidate();
};

function buildIndex(records) {
  const index = {
    byId: new Map(),
    positionById: new Map(),
    byDate: new Map(),
    byProfile: new Map(),
    byProfileDate: new Map(),
    byProfileMonth: new Map(),
    byProfileCurrencyDate: new Map(),
    varianceByProfile: new Map()
  };

  records.forEach((record, position) => {
    if (!record || typeof record !== 'object') return;
    const id = String(record.id ?? '');
    if (id && !index.byId.has(id)) {
      index.byId.set(id, record);
      index.positionById.set(id, position);
    }

    const profile = profileOf(record);
    const date = dateOf(record);
    push(index.byProfile, profile, record);
    if (date) {
      push(index.byDate, date, record);
      push(index.byProfileDate, `${profile}|${date}`, record);
      push(index.byProfileMonth, `${profile}|${date.slice(0, 7)}`, record);
      push(index.byProfileCurrencyDate, `${profile}|${currencyOf(record)}|${date}`, record);
    }

    const systemTotal = Number(record.systemTotal);
    if (systemTotal > 0) {
      let variance = index.varianceByProfile.get(profile);
      if (!variance) {
        variance = { rows: [], deficit: 0, surplus: 0, match: 0 };
        index.varianceByProfile.set(profile, variance);
      }
      const diff = Number(record.total || 0) - systemTotal;
      variance.rows.push(record);
      if (Math.abs(diff) < 0.01) variance.match += 1;
      else if (diff > 0) variance.surplus += diff;
      else variance.deficit += diff;
    }
  });

  return index;
}

function ensure() {
  const raw = S.getItem(HISTORY_KEY) || '[]';
  if (recordsCache && raw === rawCache) return indexCache;
  let parsed = [];
  try { parsed = JSON.parse(raw); } catch (e) { parsed = []; }
  recordsCache = asArray(parsed);
  rawCache = raw;
  indexCache = buildIndex(recordsCache);
  searchTextCache = new WeakMap();
  return indexCache;
}

function getHistory() {
  ensure();
  return recordsCache;
}

function eachDate(from, to, callback) {
  const start = normalizeDate(from);
  const end = normalizeDate(to);
  if (!start || !end || start > end) return false;
  const cursor = new Date(`${start}T00:00:00`);
  const last = new Date(`${end}T00:00:00`);
  const days = Math.round((last - cursor) / 86400000) + 1;
  if (!Number.isFinite(days) || days > 366) return false;
  for (let i = 0; i < days; i += 1) {
    callback(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`);
    cursor.setDate(cursor.getDate() + 1);
  }
  return true;
}

function query(options = {}) {
  const index = ensure();
  const profile = options.profileId == null ? null : String(options.profileId || 'default');
  const date = normalizeDate(options.date);
  const month = /^\d{4}-\d{2}$/.test(options.month || '') ? options.month : '';
  const currency = options.currencyCode ? String(options.currencyCode).toLowerCase() : '';
  const from = normalizeDate(options.from);
  const to = normalizeDate(options.to);

  if (profile && date) return [...(index.byProfileDate.get(`${profile}|${date}`) || [])];
  if (profile && month) return [...(index.byProfileMonth.get(`${profile}|${month}`) || [])];
  if (date && !profile) return [...(index.byDate.get(date) || [])];

  if (from && to) {
    const rows = [];
    const usedBuckets = eachDate(from, to, day => {
      const bucket = profile && currency
        ? index.byProfileCurrencyDate.get(`${profile}|${currency}|${day}`)
        : profile
          ? index.byProfileDate.get(`${profile}|${day}`)
          : index.byDate.get(day);
      if (bucket) rows.push(...bucket);
    });
    if (usedBuckets) {
      // دلاء التاريخ مرتبة من الأقدم للأحدث؛ العرض الأصلي الأحدث أولاً.
      // داخل اليوم نفسه نحافظ على ترتيب السجل الأصلي.
      if (from === to) return rows;
      const grouped = [];
      eachDate(from, to, day => grouped.push(day));
      const byDay = new Map(grouped.map(day => [day, []]));
      rows.forEach(record => byDay.get(dateOf(record))?.push(record));
      return grouped.reverse().flatMap(day => byDay.get(day) || []);
    }
  }

  let rows = profile ? [...(index.byProfile.get(profile) || [])] : [...recordsCache];
  if (month) rows = rows.filter(record => dateOf(record).startsWith(month));
  if (from) rows = rows.filter(record => dateOf(record) >= from);
  if (to) rows = rows.filter(record => dateOf(record) <= to);
  if (currency) rows = rows.filter(record => currencyOf(record) === currency);
  return rows;
}

window.CashIndexes = {
  getHistory,
  query,
  invalidate,
  normalizeDate,
  byId(id) {
    return ensure().byId.get(String(id ?? '')) || null;
  },
  indexOfId(id) {
    const position = ensure().positionById.get(String(id ?? ''));
    return position === undefined ? -1 : position;
  },
  variance(profileId = 'default') {
    return ensure().varianceByProfile.get(String(profileId || 'default')) || { rows: [], deficit: 0, surplus: 0, match: 0 };
  },
  searchText(record, builder) {
    if (!record || typeof record !== 'object') return '';
    let text = searchTextCache.get(record);
    if (text === undefined) {
      text = String(builder(record) || '');
      searchTextCache.set(record, text);
    }
    return text;
  },
  stats() {
    const index = ensure();
    return {
      records: recordsCache.length,
      ids: index.byId.size,
      dates: index.byDate.size,
      profiles: index.byProfile.size,
      profileDates: index.byProfileDate.size,
      profileMonths: index.byProfileMonth.size
    };
  }
};
})();
