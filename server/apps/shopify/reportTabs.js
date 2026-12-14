const byTitle = new Intl.Collator("en", { sensitivity: "base", numeric: true });

// The first saved ID is the default, including for existing installations.
module.exports = function reportTabs(catalog, ids, defaultId = ids[0]) {
  const shared = new Set(ids);
  return catalog.filter((item) => shared.has(item.id)).sort((a, b) => {
    if (a.id === b.id) return 0;
    if (a.id === defaultId) return -1;
    if (b.id === defaultId) return 1;
    const aName = a.dashboardTitle || a.name;
    const bName = b.dashboardTitle || b.name;
    return byTitle.compare(aName, bName) || a.id - b.id;
  });
};
