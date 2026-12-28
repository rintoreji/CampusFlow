"use strict";

const storageKey = "campusflow.reports.v1";
const statuses = {
  Submitted: "submitted",
  "In progress": "in-progress",
  Resolved: "resolved",
};
const categories = {
  Water: { color: "water", icon: "drop" },
  Electricity: { color: "power", icon: "bolt" },
};
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const byId = (id) => document.getElementById(id);
const reportForm = byId("report-form");
const reportDialog = byId("report-dialog");
const detailDialog = byId("detail-dialog");
const statusSelect = byId("new-status");
const search = byId("search");
const categoryFilter = byId("category-filter");
const statusFilter = byId("status-filter");
const adminPage = /^\/admin\/?$/.test(location.pathname);
let signedIn = false;
let selectedVersion = 0;

function setupTheme() {
  const key = "campusflow.theme";
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const toggle = byId("theme-toggle");
  const root = document.documentElement;
  let preference = null;

  try {
    const saved = localStorage.getItem(key);
    if (saved === "dark" || saved === "light") preference = saved;
  } catch {
    // The theme still works for this page when browser storage is unavailable.
  }

  function renderTheme() {
    if (preference) root.dataset.theme = preference;
    else delete root.dataset.theme;
    const dark = preference ? preference === "dark" : system.matches;
    toggle.setAttribute("aria-pressed", String(dark));
  }

  toggle.addEventListener("click", () => {
    preference = toggle.getAttribute("aria-pressed") === "true" ? "light" : "dark";
    renderTheme();
    try {
      localStorage.setItem(key, preference);
    } catch {
      // Keep the selection in use even if it cannot be saved for the next visit.
    }
  });
  system.addEventListener("change", renderTheme);
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    preference = event.newValue === "dark" || event.newValue === "light" ? event.newValue : null;
    renderTheme();
  });

  renderTheme();
  toggle.hidden = false;
}

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function iconTile(color, name) {
  const tile = element("span", "stat-icon " + color);
  tile.setAttribute("aria-hidden", "true");
  tile.append(element("i", "icon " + name));
  return tile;
}

function statusPill(status) {
  return element("span", "pill " + statuses[status], status);
}

let reports = [];
let selectedId = null;
let toastTimer;

function notify(message, error = false) {
  const toast = byId("toast");
  toast.textContent = message;
  toast.toggleAttribute("data-error", error);
  clearTimeout(toastTimer);
  if (!error) toastTimer = setTimeout(() => { toast.textContent = ""; }, 4500);
}

async function api(path, data) {
  const options = data === undefined
    ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
  let response;
  let result;
  try {
    response = await fetch(path, options);
    result = await response.json();
  } catch {
    throw new Error("CampusFlow could not reach the server. Open the address shown by Start CampusFlow.cmd.");
  }
  if (!response.ok) {
    const error = new Error(result.error || "CampusFlow could not complete the request.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function olderBrowserReports() {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(entries) ? entries.filter((entry) => entry && !entry.demo) : [];
  } catch {
    return [];
  }
}

function renderOverview() {
  const counts = { Submitted: 0, "In progress": 0, Resolved: 0 };
  let waterCount = 0;
  for (const report of reports) {
    counts[report.status]++;
    if (report.category === "Water") waterCount++;
  }
  byId("total-count").textContent = reports.length;
  byId("water-count").textContent = waterCount;
  byId("power-count").textContent = reports.length - waterCount;
  byId("done-count").textContent = counts.Resolved;
  byId("resolution-rate").textContent = reports.length ? Math.round(counts.Resolved * 100 / reports.length) + "%" : "0%";

  const bar = byId("status-bar");
  const list = byId("status-list");
  bar.replaceChildren();
  list.replaceChildren();
  for (const [status, color] of Object.entries(statuses)) {
    if (counts[status]) {
      const segment = element("span", color);
      segment.style.flex = counts[status];
      bar.append(segment);
    }
    const item = element("li");
    item.append(element("span", "status-key " + color), status, element("strong", "", counts[status]));
    list.append(item);
  }
}

function reportRow(report) {
  const row = element("tr");
  const issueCell = element("td");
  const issue = element("div", "issue");
  const category = categories[report.category];
  const label = element("div");
  label.append(element("strong", "", report.title), element("small", "", report.category + (report.demo ? " · Sample report" : "")));
  issue.append(iconTile(category.color, category.icon), label);
  issueCell.append(issue);

  const statusCell = element("td");
  statusCell.append(statusPill(report.status));
  const actionCell = element("td");
  const action = element("button", "open-report", "↗");
  action.type = "button";
  action.setAttribute("aria-label", "Open " + report.id + " " + report.title);
  action.dataset.reportId = report.id;
  actionCell.append(action);
  row.append(issueCell, element("td", "", report.location), statusCell, actionCell);
  return row;
}

function renderList(showAll = adminPage || location.hash === "#reports") {
  const query = search.value.trim().toLowerCase();
  const sorted = [...reports].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  const visibleReports = showAll ? sorted.filter((report) => {
    const searchable = [report.title, report.location, report.id].join(" ").toLowerCase();
    return searchable.includes(query)
      && (!categoryFilter.value || report.category === categoryFilter.value)
      && (!statusFilter.value || report.status === statusFilter.value);
  }) : sorted.slice(0, 4);
  byId("report-rows").replaceChildren(...visibleReports.map(reportRow));
  byId("empty").hidden = visibleReports.length > 0;
  byId("empty").textContent = sorted.length ? "No reports match your filters." : "No reports have been submitted yet.";
}

function renderPage() {
  const showAll = adminPage || location.hash === "#reports";
  const page = showAll ? "reports" : "dashboard";
  document.querySelectorAll("[data-public]").forEach((control) => { control.hidden = adminPage; });
  document.querySelectorAll("[data-page]").forEach((link) => {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  byId("page-label").textContent = adminPage ? "Maintenance admin" : showAll ? "All reports" : "Dashboard";
  byId("admin-login").hidden = !adminPage || signedIn;
  byId("admin-heading").hidden = !adminPage || !signedIn;
  byId("admin-nav").toggleAttribute("aria-current", adminPage);
  if (adminPage) byId("admin-nav").setAttribute("aria-current", "page");
  byId("public-nav").hidden = !adminPage;
  byId("sign-out").hidden = !adminPage || !signedIn;
  byId("import-reports").hidden = !adminPage || !signedIn || !olderBrowserReports().length;
  byId("status-form").hidden = !adminPage || !signedIn;
  byId("dashboard").hidden = showAll;
  byId("overview").hidden = adminPage ? !signedIn : showAll;
  byId("report-layout").hidden = adminPage && !signedIn;
  byId("status-panel").hidden = showAll;
  byId("reports-heading").hidden = adminPage || !showAll;
  byId("filters").hidden = !showAll;
  byId("view-all").hidden = showAll;
  byId("report-layout").classList.toggle("full", showAll);
  byId("list-title").textContent = showAll ? "Report register" : "Recent reports";
  byId("list-description").hidden = showAll;
  renderOverview();
  renderList(showAll);
}

function renderDetail(report) {
  byId("detail-id").textContent = report.id + (report.demo ? " · Sample report" : "");
  byId("detail-title").textContent = report.title;
  byId("detail-category").textContent = report.category;
  byId("detail-location").textContent = report.location;
  byId("detail-date").textContent = dateFormat.format(new Date(report.createdAt));
  byId("detail-status").replaceChildren(statusPill(report.status));
  byId("detail-description").textContent = report.description;
  byId("detail-history").replaceChildren(...report.history.map(({ status, at, note }) => {
    const item = element("li", "", status);
    const time = element("time", "", dateFormat.format(new Date(at)));
    time.dateTime = at;
    item.append(time);
    if (note) item.append(element("p", "history-note", note));
    return item;
  }));
  statusSelect.value = report.status;
  selectedVersion = report.history.length;
}

document.querySelectorAll("[data-new]").forEach((button) => {
  button.addEventListener("click", () => {
    byId("report-error").textContent = "";
    reportDialog.showModal();
  });
});
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
byId("help").addEventListener("click", () => byId("help-dialog").showModal());
search.addEventListener("input", () => renderList());
categoryFilter.addEventListener("change", () => renderList());
statusFilter.addEventListener("change", () => renderList());

byId("report-rows").addEventListener("click", (event) => {
  const button = event.target.closest("[data-report-id]");
  if (!button) return;
  const report = reports.find((entry) => entry.id === button.dataset.reportId);
  if (!report) return;
  selectedId = report.id;
  byId("status-note").value = "";
  byId("status-error").textContent = "";
  renderDetail(report);
  detailDialog.showModal();
});

detailDialog.addEventListener("close", () => {
  const previousButton = [...document.querySelectorAll("[data-report-id]")]
    .find((button) => button.dataset.reportId === selectedId);
  const fallback = adminPage && !signedIn
    ? byId("login-form").elements.username
    : adminPage || location.hash === "#reports" ? search : byId("view-all");
  (previousButton || fallback).focus();
  selectedId = null;
});

reportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = byId("report-error");
  error.textContent = "";
  const data = new FormData(reportForm);
  const category = data.get("category");
  const title = data.get("title").trim();
  const locationName = data.get("location").trim();
  const description = data.get("description").trim();
  if (!Object.hasOwn(categories, category) || !title || !locationName || !description) {
    error.textContent = "Choose a category and fill in the title, location and description.";
    return;
  }
  const submit = reportForm.querySelector('[type="submit"]');
  submit.disabled = true;
  let report;
  try {
    report = await api("/api/reports", { category, title, location: locationName, description });
  } catch (failure) {
    error.textContent = failure.message;
    return;
  } finally {
    submit.disabled = false;
  }
  reports = [report, ...reports.filter((item) => item.id !== report.id)];
  reportForm.reset();
  search.value = "";
  categoryFilter.value = "";
  statusFilter.value = "";
  reportDialog.close();
  location.hash = "#reports";
  renderPage();
  byId("main").focus();
  notify("Report " + report.id + " submitted.");
});

byId("status-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!adminPage || !signedIn || !selectedId) return;
  const error = byId("status-error");
  error.textContent = "";
  const status = statusSelect.value;
  const note = byId("status-note").value.trim();
  const submit = event.currentTarget.querySelector('[type="submit"]');
  submit.disabled = true;
  let updated;
  try {
    updated = await api("/api/admin/reports/" + selectedId, { status, note, version: selectedVersion });
  } catch (failure) {
    if (failure.status === 401) {
      signedIn = false;
      detailDialog.close();
      renderPage();
      byId("login-error").textContent = failure.message;
    } else if (failure.status === 409) {
      detailDialog.close();
      await refreshReports();
      notify(failure.message, true);
    } else {
      error.textContent = failure.message;
    }
    return;
  } finally {
    submit.disabled = false;
  }
  reports = reports.map((report) => report.id === updated.id ? updated : report);
  renderPage();
  detailDialog.close();
  notify("Status updated to " + status.toLowerCase() + ".");
});

byId("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  const error = byId("login-error");
  error.textContent = "";
  submit.disabled = true;
  try {
    const result = await api("/api/admin/login", {
      username: form.elements.username.value.trim(),
      password: form.elements.password.value,
    });
    signedIn = result.signedIn;
    form.reset();
    await refreshReports();
    search.focus();
  } catch (failure) {
    error.textContent = failure.message;
  } finally {
    submit.disabled = false;
  }
});

byId("sign-out").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", {});
    signedIn = false;
    renderPage();
    byId("login-form").elements.username.focus();
  } catch (failure) {
    notify(failure.message, true);
  }
});

byId("import-reports").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await api("/api/admin/import", { reports: olderBrowserReports() });
    await refreshReports();
    notify(result.imported ? "Imported " + result.imported + " older report(s)." : "Those reports have already been imported.");
  } catch (failure) {
    notify(failure.message, true);
  } finally {
    button.disabled = false;
  }
});

window.addEventListener("hashchange", renderPage);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && (!adminPage || signedIn)) refreshReports();
});

async function refreshReports() {
  try {
    reports = await api("/api/reports");
  } catch (error) {
    notify(error.message, true);
  }
  renderPage();
}

async function start() {
  renderPage();
  if (location.protocol === "file:") {
    notify("Start CampusFlow.cmd to open the app with its report server.", true);
    return;
  }
  if (adminPage) {
    document.title = "CampusFlow | Maintenance admin";
    try {
      signedIn = (await api("/api/admin/session")).signedIn;
    } catch (error) {
      byId("login-error").textContent = error.message;
    }
    if (!signedIn) return;
  }
  await refreshReports();
}

setupTheme();
start();
