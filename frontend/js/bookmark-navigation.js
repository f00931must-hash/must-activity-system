// Presentation only: reuse the existing status filter and registration lookup.
const tabs = [...document.querySelectorAll('[data-bookmark]')];
const status = document.getElementById('statusFilter');
const activities = document.getElementById('activityPage');
const lookup = document.getElementById('lookupPage');
let current = 'activities';
let previousStatus = status.value;
function selectBookmark(name) {
  if (!tabs.some(tab => tab.dataset.bookmark === name)) return;
  if (current === 'activities') previousStatus = status.value;
  current = name;
  tabs.forEach(tab => {
    const selected = tab.dataset.bookmark === name;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  activities.classList.toggle('hidden', name === 'lookup');
  lookup.classList.toggle('hidden', name !== 'lookup');
  if (name === 'lookup') return;
  const feedback = name === 'feedback';
  activities.setAttribute('aria-labelledby', feedback ? 'tab-feedback' : 'tab-activities');
  status.value = feedback ? 'feedback' : previousStatus;
  status.disabled = feedback;
  document.getElementById('activityPageTitle').textContent = feedback ? '活動回饋' : '近期活動';
  document.getElementById('activityPageHint').textContent = feedback ? '留下參與感受，讓下一次活動更貼近你。' : '選一場喜歡的活動，為自己留一點時間。';
  status.dispatchEvent(new Event('change', { bubbles: true }));
}
tabs.forEach(tab => {
  tab.addEventListener('click', () => selectBookmark(tab.dataset.bookmark));
  tab.addEventListener('keydown', event => {
    let index = tabs.indexOf(tab);
    if (event.key === 'ArrowRight') index = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') index = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = tabs.length - 1;
    else return;
    event.preventDefault();
    selectBookmark(tabs[index].dataset.bookmark);
    tabs[index].focus();
  });
});
// A cover uses an already-linked image, without replacing any attachment link.
const list = document.getElementById('activityList');
function decorateCards() {
  list.querySelectorAll('.activity-card:not([data-bookmark-styled])').forEach(card => {
    card.dataset.bookmarkStyled = 'true';
    const imageLink = [...card.querySelectorAll('.compact-attachments a[href]')].find(link => /\.(png|jpe?g|webp|gif)(?:$|[?#])/i.test(link.getAttribute('href') || ''));
    if (imageLink) {
      const cover = document.createElement('img');
      cover.className = 'bookmark-cover';
      cover.src = imageLink.href;
      cover.alt = '';
      cover.loading = 'lazy';
      cover.addEventListener('error', () => cover.remove(), { once: true });
      card.prepend(cover);
    }
  });
}
new MutationObserver(decorateCards).observe(list, { childList: true });
decorateCards();
