// Old links: chart.html?t=… and /?t=… open the chart tab of the Stock page.
(() => {
  const old = /\/chart(\.html)?$/.test(location.pathname);
  if (!old && !/[?&]t=/.test(location.search)) return;
  const p = new URLSearchParams(location.search);
  if (!p.has('tab')) p.set('tab', 'chart');
  location.replace(`stock.html?${p}`);
})();
