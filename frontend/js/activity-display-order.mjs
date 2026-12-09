// Sort a copy for display; never change stored activity dates or statuses.
export function sortActivitiesForDisplay(items, statusOf, now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
  const part = type => parts.find(p => p.type === type).value;
  const today = Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')));
  const rank = {open:0, upcoming:1, feedback:2, closed:3};
  function dateValue(item) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(item.date || ''));
    if (!match) return Infinity;
    const value = Date.UTC(+match[1], +match[2] - 1, +match[3]);
    return new Date(value).toISOString().slice(0,10) === match[0] ? value : Infinity;
  }
  function startMinutes(item) {
    const match = /(?:^|\s)(\d{1,2}):(\d{2})/.exec(String(item.activityTime || item.plannedTime || item.time || ''));
    return match && +match[1] < 24 && +match[2] < 60 ? +match[1] * 60 + +match[2] : Infinity;
  }
  return [...items].sort((a,b) => {
    const priority = (rank[statusOf(a)] ?? 2) - (rank[statusOf(b)] ?? 2);
    if (priority) return priority;
    const ad = dateValue(a), bd = dateValue(b);
    if (ad !== bd) {
      if (!Number.isFinite(ad)) return 1;
      if (!Number.isFinite(bd)) return -1;
      const ap = ad < today, bp = bd < today;
      if (ap !== bp) return ap ? 1 : -1;
      return ap ? bd - ad : ad - bd;
    }
    const at = startMinutes(a), bt = startMinutes(b);
    return at === bt ? 0 : at < bt ? -1 : 1;
  });
}
