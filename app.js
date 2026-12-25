// Book Club Shelf — Stage 5
// Logins and shared data via Supabase. Everyone signed in sees all three
// shelves; you can only change your own (enforced by the database rules
// in supabase/setup.sql, not just by this page).

const READERS = [
  { id: "chun", name: "Chun" },
  { id: "daeun", name: "Daeun" },
  { id: "sun", name: "Sun" },
];

// ---------- Page elements ----------
const noticeEl = document.getElementById("notice");
const loginView = document.getElementById("login-view");
const appView = document.getElementById("app-view");
const userBar = document.getElementById("user-bar");
const shelvesEl = document.getElementById("shelves");
const tabsEl = document.getElementById("tabs");

function showNotice(text) {
  noticeEl.textContent = text;
  noticeEl.hidden = false;
  loginView.hidden = true;
  appView.hidden = true;
  userBar.hidden = true;
}

// ---------- Connect to Supabase ----------
const cfg = window.APP_CONFIG || {};
let db = null;
if (!cfg.supabaseUrl || cfg.supabaseUrl.includes("PASTE") || !window.supabase) {
  showNotice("Setup needed: add your Supabase project address and public key to config.js.");
} else {
  db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
}

// ---------- State ----------
let entries = [];
let myReader = null;              // "chun" | "daeun" | "sun"
let activeReader = READERS[0].id; // which tab is showing on phones
let editingId = null;             // id of the entry being edited, or null when adding
const filters = { chun: "all", daeun: "all", sun: "all" }; // status filter per column
const PER_PAGE = 3;                                          // cards per shelf page
const shelfPage = { chun: 0, daeun: 0, sun: 0 };             // current page per shelf (0 = first)

// Sort per shelf: "mine" (the owner's arranged order) or "recent" (recently updated).
// Remembered on this device.
const SORT_KEY = "book-club-shelf:sort";
const sortMode = Object.assign({ chun: "mine", daeun: "mine", sun: "mine" },
  (() => { try { return JSON.parse(localStorage.getItem(SORT_KEY)) || {}; } catch { return {}; } })());
function setSortMode(readerId, mode) {
  sortMode[readerId] = mode;
  shelfPage[readerId] = 0;
  try { localStorage.setItem(SORT_KEY, JSON.stringify(sortMode)); } catch { /* private mode: fine */ }
  render();
}

let arranging = false;  // true while you're rearranging your own shelf
let arrangeOrder = [];  // entry ids in their new order (unsaved)

// ---------- Logging in and out ----------
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const loginBtn = document.getElementById("login-btn");

function showLogin() {
  noticeEl.hidden = true;
  appView.hidden = true;
  userBar.hidden = true;
  loginView.hidden = false;
}

loginForm.addEventListener("submit", async ev => {
  ev.preventDefault();
  loginError.hidden = true;
  loginBtn.disabled = true;
  loginBtn.textContent = "Logging in…";
  const { error } = await db.auth.signInWithPassword({
    email: document.getElementById("login-email").value.trim(),
    password: document.getElementById("login-password").value,
  });
  loginBtn.disabled = false;
  loginBtn.textContent = "Log in";
  if (error) {
    loginError.textContent = "That email and password didn't match. Try again.";
    loginError.hidden = false;
    return;
  }
  loginForm.reset();
  enterApp();
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  stopFeed();
  arranging = false;
  arrangeOrder = [];
  await db.auth.signOut();
  myReader = null;
  entries = [];
  showLogin();
});

// ---------- After logging in ----------
async function enterApp() {
  showNotice("Loading shelves…");
  const { data: { user } } = await db.auth.getUser();
  if (!user) return showLogin();

  const { data: me, error } = await db
    .from("readers").select("reader").eq("user_id", user.id).maybeSingle();
  if (error) return showNotice("Couldn't reach the database. Try refreshing the page.");
  if (!me) return showNotice("This account isn't linked to Chun, Daeun or Sun yet. (Setup step D.)");

  myReader = me.reader;
  activeReader = myReader;
  document.getElementById("user-name").textContent =
    READERS.find(r => r.id === myReader).name;

  if (!(await loadEntries())) return;
  noticeEl.hidden = true;
  userBar.hidden = false;
  appView.hidden = false;
  render();
  loadFeed();
  subscribeShelves();
}

async function loadEntries() {
  const { data, error } = await db
    .from("entries").select("*").order("updated_at", { ascending: false });
  if (error) {
    console.error(error);
    showNotice(/updated_at/.test(error.message || "")
      ? "The database needs an update: run supabase/medium-updated.sql in the Supabase SQL Editor, then refresh."
      : "Couldn't load the shelves. Try refreshing the page.");
    return false;
  }
  entries = data;
  return true;
}

// ---------- Drawing the page ----------
function starsHTML(rating) {
  const pct = (rating / 5) * 100;
  return `<span class="stars" aria-label="${rating} out of 5 stars">` +
         `<span class="stars-bg">★★★★★</span>` +
         `<span class="stars-fill" style="width:${pct}%">★★★★★</span></span>`;
}

function render() {
  // Tabs (phones only)
  tabsEl.innerHTML = "";
  for (const r of READERS) {
    const tab = document.createElement("button");
    tab.className = "tab";
    tab.textContent = r.name;
    tab.setAttribute("aria-selected", r.id === activeReader);
    tab.addEventListener("click", () => { activeReader = r.id; render(); });
    tabsEl.appendChild(tab);
  }

  // Columns
  shelvesEl.innerHTML = "";
  for (const r of READERS) {
    const isMine = r.id === myReader;
    const theirs = sortForShelf(entries.filter(e => e.reader === r.id), r.id);

    const shelf = document.createElement("section");
    shelf.className = "shelf" + (r.id === activeReader ? " active" : "");

    const head = document.createElement("div");
    head.className = "shelf-head";
    const h2 = document.createElement("h2");
    h2.textContent = r.name;
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = `${theirs.length} series`;
    head.append(h2, count);
    shelf.appendChild(head);

    // Rearranging your own shelf: show the arrange list instead of the cards
    if (isMine && arranging) {
      buildArrangeList(shelf, theirs);
      shelvesEl.appendChild(shelf);
      continue;
    }

    // Sort toggle (anyone, any shelf) + Arrange button (your shelf only)
    if (theirs.length > 1) {
      const sortRow = make("div", "sort-row");
      sortRow.appendChild(make("span", "sort-label", "Sort:"));
      for (const [mode, text] of [["mine", isMine ? "My order" : `${r.name}'s order`], ["recent", "Recently updated"]]) {
        const btn = make("button", "chip sort-chip", text);
        btn.type = "button";
        btn.setAttribute("aria-pressed", sortMode[r.id] === mode);
        btn.addEventListener("click", () => setSortMode(r.id, mode));
        sortRow.appendChild(btn);
      }
      if (isMine) {
        const arrange = make("button", "small-btn arrange-btn", "↕ Arrange");
        arrange.type = "button";
        arrange.addEventListener("click", startArranging);
        sortRow.appendChild(arrange);
      }
      shelf.appendChild(sortRow);
    }

    // Filter chips: All / Reading / Finished / Plan to read / Dropped
    const current = filters[r.id];
    if (theirs.length > 0) {
      const chips = make("div", "filters");
      for (const key of ["all", ...Object.keys(STATUS_LABELS)]) {
        const n = key === "all" ? theirs.length : theirs.filter(e => e.status === key).length;
        const chip = make("button", "chip", `${key === "all" ? "All" : STATUS_LABELS[key]} (${n})`);
        chip.type = "button";
        chip.setAttribute("aria-pressed", key === current);
        chip.addEventListener("click", () => { filters[r.id] = key; shelfPage[r.id] = 0; render(); });
        chips.appendChild(chip);
      }
      shelf.appendChild(chips);
    }

    const shown = current === "all" ? theirs : theirs.filter(e => e.status === current);

    if (theirs.length === 0) {
      shelf.appendChild(make("p", "empty", "Nothing on the shelf yet."));
    } else if (shown.length === 0) {
      shelf.appendChild(make("p", "empty", `Nothing marked "${STATUS_LABELS[current]}".`));
    }

    // Pages of 3: keep the page number valid if entries were removed or filtered
    const totalPages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
    const page = Math.min(shelfPage[r.id], totalPages - 1);
    shelfPage[r.id] = page;
    for (const e of shown.slice(page * PER_PAGE, (page + 1) * PER_PAGE)) {
      shelf.appendChild(buildCard(e, isMine));
    }

    if (totalPages > 1) {
      const pager = make("div", "pager");
      const prev = make("button", "pager-btn", "‹");
      prev.type = "button";
      prev.disabled = page === 0;
      prev.setAttribute("aria-label", `Previous page of ${r.name}'s shelf`);
      prev.addEventListener("click", () => { shelfPage[r.id] = page - 1; render(); });

      const label = make("span", "pager-label", `Page ${page + 1} of ${totalPages}`);

      const next = make("button", "pager-btn", "›");
      next.type = "button";
      next.disabled = page >= totalPages - 1;
      next.setAttribute("aria-label", `Next page of ${r.name}'s shelf`);
      next.addEventListener("click", () => { shelfPage[r.id] = page + 1; render(); });

      pager.append(prev, label, next);
      shelf.appendChild(pager);
    }

    if (isMine) {
      const add = document.createElement("button");
      add.className = "btn add-btn";
      add.type = "button";
      add.textContent = "+ Add series";
      add.addEventListener("click", () => openForm(null));
      shelf.appendChild(add);
    }

    shelvesEl.appendChild(shelf);
  }
}

// ---------- Sorting & arranging ----------
function sortForShelf(list, readerId) {
  if (sortMode[readerId] === "recent") return list; // already newest-updated first
  return [...list].sort((a, b) =>
    (a.position ?? Infinity) - (b.position ?? Infinity) ||
    new Date(b.updated_at) - new Date(a.updated_at));
}

function startArranging() {
  // Start from the owner's arranged order, whatever sort is showing
  const mine = entries.filter(e => e.reader === myReader);
  const prevMode = sortMode[myReader];
  sortMode[myReader] = "mine";
  arrangeOrder = sortForShelf(mine, myReader).map(e => e.id);
  sortMode[myReader] = prevMode;
  arranging = true;
  render();
}

function stopArranging() {
  arranging = false;
  arrangeOrder = [];
  render();
}

function moveInOrder(id, delta) {
  const i = arrangeOrder.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= arrangeOrder.length) return;
  [arrangeOrder[i], arrangeOrder[j]] = [arrangeOrder[j], arrangeOrder[i]];
  render();
}

function buildArrangeList(shelf, mine) {
  // Keep the unsaved order; series added meanwhile (e.g. on another device) go on top
  const byId = new Map(mine.map(e => [e.id, e]));
  const added = mine.filter(e => !arrangeOrder.includes(e.id)).map(e => e.id);
  arrangeOrder = [...added, ...arrangeOrder.filter(id => byId.has(id))];

  shelf.appendChild(make("p", "arrange-help",
    "Drag ≡ to move a series, or use ▲ ▼. Then click Done to save."));

  const list = make("ul", "arrange-list");
  arrangeOrder.forEach((id, index) => {
    const e = byId.get(id);
    const item = make("li", "arrange-item");
    item.dataset.id = id;

    const handle = make("span", "drag-handle", "≡");
    handle.title = "Drag to move";
    handle.setAttribute("aria-hidden", "true");
    item.appendChild(handle);

    const cover = safeUrl(e.cover_url);
    if (cover) {
      const img = make("img", "arrange-cover");
      img.src = cover;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => img.remove());
      item.appendChild(img);
    }

    item.appendChild(make("span", "arrange-title", e.title));

    const up = make("button", "arrow-btn", "▲");
    up.type = "button";
    up.disabled = index === 0;
    up.setAttribute("aria-label", `Move ${e.title} up`);
    up.addEventListener("click", () => moveInOrder(id, -1));
    const down = make("button", "arrow-btn", "▼");
    down.type = "button";
    down.disabled = index === arrangeOrder.length - 1;
    down.setAttribute("aria-label", `Move ${e.title} down`);
    down.addEventListener("click", () => moveInOrder(id, 1));
    item.append(up, down);

    list.appendChild(item);
  });
  shelf.appendChild(list);

  // Drag and drop (mouse + touch) via SortableJS
  if (window.Sortable) {
    window.Sortable.create(list, {
      handle: ".drag-handle",
      animation: 150,
      ghostClass: "arrange-ghost",
      onEnd: () => {
        arrangeOrder = [...list.children].map(li => li.dataset.id);
        render(); // refresh which ▲▼ buttons are disabled
      },
    });
  }

  const actions = make("div", "arrange-actions");
  const cancel = make("button", "btn ghost arrange-cancel", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", stopArranging);
  const done = make("button", "btn primary", "Done");
  done.type = "button";
  done.addEventListener("click", () => saveArrangement(done));
  actions.append(cancel, done);
  shelf.appendChild(actions);
}

async function saveArrangement(button) {
  button.disabled = true;
  button.textContent = "Saving…";
  const { error } = await db.rpc("set_shelf_order", { entry_ids: arrangeOrder });
  if (error) {
    console.error(error);
    button.disabled = false;
    button.textContent = "Done";
    alert(/set_shelf_order/.test(error.message || "")
      ? "The database needs an update: run supabase/arrange.sql in the Supabase SQL Editor."
      : "Couldn't save the new order.\n\nDetails: " + (error.message || ""));
    return;
  }
  arranging = false;
  arrangeOrder = [];
  sortMode[myReader] = "mine";
  shelfPage[myReader] = 0;
  try { localStorage.setItem(SORT_KEY, JSON.stringify(sortMode)); } catch { /* fine */ }
  if (await loadEntries()) render();
}

// ---------- One series card ----------
const STATUS_LABELS = {
  reading: "Reading",
  on_hold: "On Hold",
  finished: "Finished",
  plan: "Plan to read",
  dropped: "Dropped",
};

// Only allow normal web links (blocks sneaky "javascript:" links).
function safeUrl(text) {
  if (!text) return null;
  try {
    const url = new URL(text.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text; // textContent keeps typed text safe
  return el;
}

function buildCard(e, isMine) {
  const status = e.status || "reading";
  const card = make("article", `card status-${status}`);

  const cover = safeUrl(e.cover_url);
  if (cover) {
    const img = make("img", "cover");
    img.src = cover;
    img.alt = "";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove()); // broken link → just hide it
    card.appendChild(img);
  }

  const body = make("div", "card-body");
  body.appendChild(make("div", "card-title", e.title));
  if (e.author) body.appendChild(make("div", "card-author", e.author));
  body.appendChild(make("span", "badge", STATUS_LABELS[status] || status));
  if (e.medium) body.appendChild(make("span", "badge medium", e.medium));

  // Progress: "Ch 120 of 450" + bar
  const cur = e.current_chapter;
  const total = e.chapters;
  let progressText = null;
  if (cur != null && total) progressText = `Ch ${cur} of ${total}`;
  else if (cur != null) progressText = `Ch ${cur}`;
  else if (total) progressText = `${total} chapters`;
  const pagesText = e.pages ? `${Number(e.pages).toLocaleString()} pages` : null;
  const progressLine = [progressText, pagesText].filter(Boolean).join(" · ");
  if (progressLine) body.appendChild(make("div", "progress-text", progressLine));
  if (cur != null && total > 0) {
    const bar = make("div", "progress");
    const fill = make("div");
    fill.style.width = `${Math.min(100, (cur / total) * 100)}%`;
    bar.appendChild(fill);
    body.appendChild(bar);
  }

  // Rating + link
  const meta = make("div", "card-meta");
  const stars = make("span");
  const rating = Number(e.rating);
  if (rating) stars.innerHTML = starsHTML(rating);
  else stars.appendChild(make("em", null, "Not rated"));
  meta.appendChild(stars);
  const source = safeUrl(e.source_url);
  if (source) {
    const a = make("a", null, "Read it ↗");
    a.href = source;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    meta.appendChild(a);
  }
  body.appendChild(meta);

  if (e.notes) body.appendChild(make("p", "notes", e.notes));

  // "Also reading": the same series on someone else's shelf
  const also = alsoReadingText(e);
  if (also) body.appendChild(make("div", "also", "📚 " + also));

  if (e.updated_at) {
    const updated = make("div", "updated", "Updated " + timeAgo(e.updated_at));
    updated.title = new Date(e.updated_at).toLocaleString();
    body.appendChild(updated);
  }

  // Your own cards get +1 and Edit buttons
  if (isMine) {
    const actions = make("div", "card-actions");
    if (status === "reading") {
      const plus = make("button", "small-btn", "+1 chapter");
      plus.type = "button";
      plus.addEventListener("click", () => addChapter(e, plus));
      actions.appendChild(plus);
    }
    const edit = make("button", "small-btn", "Edit");
    edit.type = "button";
    edit.addEventListener("click", () => openForm(e));
    actions.appendChild(edit);
    body.appendChild(actions);
  }

  card.appendChild(body);
  return card;
}

async function addChapter(e, button) {
  button.disabled = true;
  const next = (e.current_chapter || 0) + 1;
  const { error } = await db.from("entries").update({ current_chapter: next }).eq("id", e.id);
  if (error) {
    button.disabled = false;
    alert("Couldn't update the chapter. Check your connection and try again.");
    return;
  }
  if (await loadEntries()) render(); // reload so "Updated just now" and the order refresh
}

// Same title, ignoring capitals, spaces and punctuation ("The Wandering Inn" = "the wandering inn!")
function sameTitleKey(title) {
  return (title || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const ALSO_PHRASES = {
  reading: name => `${name} is also reading this`,
  on_hold: name => `${name} has this on hold`,
  finished: name => `${name} has read this`,
  plan: name => `${name} wants to read this`,
  dropped: name => `${name} dropped this`,
};

function alsoReadingText(e) {
  const key = sameTitleKey(e.title);
  if (!key) return null;
  const phrases = [];
  for (const r of READERS) {
    if (r.id === e.reader) continue;
    const match = entries.find(x => x.reader === r.id && sameTitleKey(x.title) === key);
    if (match) {
      const phrase = ALSO_PHRASES[match.status] || ALSO_PHRASES.reading;
      phrases.push(phrase(r.name));
    }
  }
  return phrases.length ? phrases.join(" · ") : null;
}

// "just now", "5 minutes ago", "yesterday", "3 weeks ago"...
function timeAgo(isoTime) {
  const seconds = Math.max(0, (Date.now() - new Date(isoTime).getTime()) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) { const w = Math.floor(days / 7); return w === 1 ? "1 week ago" : `${w} weeks ago`; }
  if (days < 365) { const m = Math.floor(days / 30); return m === 1 ? "1 month ago" : `${m} months ago`; }
  const y = Math.floor(days / 365);
  return y === 1 ? "1 year ago" : `${y} years ago`;
}

// ---------- Star rating input (half stars) ----------
const ratingEl = document.getElementById("f-rating");
const ratingFill = ratingEl.querySelector(".stars-fill");
let formRating = 0;

function setFormRating(value) {
  formRating = Math.max(0, Math.min(5, value));
  ratingFill.style.width = `${(formRating / 5) * 100}%`;
  ratingEl.setAttribute("aria-valuenow", formRating);
  ratingEl.setAttribute("aria-valuetext", formRating ? `${formRating} stars` : "Not rated");
}

ratingEl.addEventListener("click", ev => {
  const box = ratingEl.querySelector(".stars-bg").getBoundingClientRect();
  const fraction = (ev.clientX - box.left) / box.width;
  // Round up to the nearest half star
  setFormRating(Math.ceil(fraction * 10) / 2);
});
ratingEl.addEventListener("keydown", ev => {
  if (ev.key === "ArrowRight" || ev.key === "ArrowUp") { setFormRating(formRating + 0.5); ev.preventDefault(); }
  if (ev.key === "ArrowLeft" || ev.key === "ArrowDown") { setFormRating(formRating - 0.5); ev.preventDefault(); }
});
document.getElementById("clear-rating").addEventListener("click", () => setFormRating(0));

// ---------- Add / edit form ----------
const dialog = document.getElementById("entry-dialog");
const form = document.getElementById("entry-form");
const titleInput = document.getElementById("f-title");
const chaptersInput = document.getElementById("f-chapters");
const currentInput = document.getElementById("f-current");
const statusInput = document.getElementById("f-status");
const sourceInput = document.getElementById("f-source");
const coverInput = document.getElementById("f-cover");
const notesInput = document.getElementById("f-notes");
const authorInput = document.getElementById("f-author");
const mediumInput = document.getElementById("f-medium");
const pagesInput = document.getElementById("f-pages");
const lookupBtn = document.getElementById("lookup-btn");
const lookupResults = document.getElementById("lookup-results");
const deleteBtn = document.getElementById("delete-btn");
const saveBtn = form.querySelector('button[type="submit"]');

// Turn database errors into something readable
function saveErrorMessage(error) {
  const msg = error.message || "";
  if (/column/i.test(msg) && /(does not exist|could not find)/i.test(msg)) {
    return "Couldn't save: the database is missing a field. Run the latest stage SQL file " +
           "(e.g. supabase/stage5.sql) in the Supabase SQL Editor.\n\nDetails: " + msg;
  }
  if (/row-level security/i.test(msg)) {
    return "Couldn't save: the database says this isn't your shelf.\n\nDetails: " + msg;
  }
  if (/failed to fetch|network/i.test(msg)) {
    return "Couldn't save. Check your internet connection and try again.";
  }
  return "Couldn't save that.\n\nDetails: " + msg;
}

function numberOrNull(input) {
  return input.value === "" ? null : Math.max(0, parseInt(input.value, 10));
}

// Links must be normal web links; show a message on the box if not.
for (const input of [sourceInput, coverInput]) {
  input.addEventListener("input", () => input.setCustomValidity(""));
}
function checkLink(input) {
  const value = input.value.trim();
  if (value && !safeUrl(value)) {
    input.setCustomValidity("Links need to start with http:// or https://");
    input.reportValidity();
    return false;
  }
  return true;
}

function openForm(entry) {
  editingId = entry ? entry.id : null;
  document.getElementById("dialog-title").textContent = entry ? "Edit series" : "Add a series";
  titleInput.value = entry ? entry.title : "";
  chaptersInput.value = entry && entry.chapters != null ? entry.chapters : "";
  currentInput.value = entry && entry.current_chapter != null ? entry.current_chapter : "";
  statusInput.value = entry ? entry.status || "reading" : "reading";
  sourceInput.value = entry ? entry.source_url || "" : "";
  coverInput.value = entry ? entry.cover_url || "" : "";
  notesInput.value = entry ? entry.notes || "" : "";
  authorInput.value = entry ? entry.author || "" : "";
  mediumInput.value = entry ? entry.medium || "" : "";
  pagesInput.value = entry && entry.pages != null ? entry.pages : "";
  lookupResults.hidden = true;
  lookupResults.innerHTML = "";
  sourceInput.setCustomValidity("");
  coverInput.setCustomValidity("");
  setFormRating(entry ? Number(entry.rating) || 0 : 0);
  deleteBtn.hidden = !entry;
  dialog.showModal();
  titleInput.focus();
}

form.addEventListener("submit", async ev => {
  ev.preventDefault();
  const title = titleInput.value.trim();
  if (!title) return;
  if (!checkLink(sourceInput) || !checkLink(coverInput)) return;
  const fields = {
    title,
    author: authorInput.value.trim() || null,
    medium: mediumInput.value.trim() || null,
    status: statusInput.value,
    current_chapter: numberOrNull(currentInput),
    chapters: numberOrNull(chaptersInput),
    pages: numberOrNull(pagesInput),
    rating: formRating,
    source_url: safeUrl(sourceInput.value),
    cover_url: safeUrl(coverInput.value),
    notes: notesInput.value.trim() || null,
  };

  saveBtn.disabled = true;
  const { error } = editingId
    ? await db.from("entries").update(fields).eq("id", editingId)
    : await db.from("entries").insert({ ...fields, reader: myReader });
  saveBtn.disabled = false;

  if (error) {
    console.error(error);
    alert(saveErrorMessage(error));
    return;
  }
  dialog.close();
  if (await loadEntries()) render();
});

deleteBtn.addEventListener("click", async () => {
  const e = entries.find(x => x.id === editingId);
  if (!e || !confirm(`Delete "${e.title}"?`)) return;
  const { error } = await db.from("entries").delete().eq("id", editingId);
  if (error) {
    alert("Couldn't delete that. Check your connection and try again.");
    return;
  }
  dialog.close();
  if (await loadEntries()) render();
});

document.getElementById("cancel-btn").addEventListener("click", () => dialog.close());

// ---------- Book lookup (Open Library: free, no key needed) ----------
function lookupMessage(text) {
  lookupResults.innerHTML = "";
  lookupResults.appendChild(make("div", "lookup-msg", text));
  lookupResults.hidden = false;
}

async function findBook() {
  const query = titleInput.value.trim();
  if (!query) {
    lookupMessage("Type a title first, then click Find book.");
    return;
  }
  lookupBtn.disabled = true;
  lookupMessage("Searching…");
  try {
    const url = "https://openlibrary.org/search.json?limit=8" +
      "&fields=title,author_name,cover_i,first_publish_year,number_of_pages_median" +
      "&q=" + encodeURIComponent(query);
    const res = await fetch(url);
    if (!res.ok) throw new Error("bad response");
    const data = await res.json();
    showResults(data.docs || []);
  } catch {
    lookupMessage("Couldn't reach Open Library right now. You can fill in the details by hand.");
  } finally {
    lookupBtn.disabled = false;
  }
}

function showResults(docs) {
  if (docs.length === 0) {
    lookupMessage("No matches found. Webnovels usually aren't listed, so fill in the details by hand.");
    return;
  }
  lookupResults.innerHTML = "";
  for (const d of docs) {
    const author = (d.author_name || []).slice(0, 2).join(", ");
    const cover = Number.isInteger(d.cover_i)
      ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`
      : null;

    const item = make("button", "lookup-item");
    item.type = "button";
    if (cover) {
      const img = document.createElement("img");
      img.src = `https://covers.openlibrary.org/b/id/${d.cover_i}-S.jpg`;
      img.alt = "";
      item.appendChild(img);
    } else {
      item.appendChild(make("span", "no-cover"));
    }
    const text = make("span");
    text.appendChild(make("div", "lookup-title", d.title || "Untitled"));
    const pages = Number.isInteger(d.number_of_pages_median) && d.number_of_pages_median > 0
      ? d.number_of_pages_median
      : null;
    const sub = [author, d.first_publish_year, pages && `${pages} pages`].filter(Boolean).join(" · ");
    if (sub) text.appendChild(make("div", "lookup-sub", sub));
    item.appendChild(text);

    item.addEventListener("click", () => {
      if (d.title) titleInput.value = d.title.slice(0, 200);
      if (author) authorInput.value = author.slice(0, 200);
      if (pages) pagesInput.value = pages;
      if (cover) {
        coverInput.value = cover;
        coverInput.setCustomValidity("");
      }
      lookupResults.hidden = true;
    });
    lookupResults.appendChild(item);
  }
  lookupResults.appendChild(make("div", "lookup-msg", "Not the right one? Just fill in the details by hand."));
  lookupResults.hidden = false;
}

lookupBtn.addEventListener("click", findBook);
// Pressing Enter in the title box searches instead of saving the form
titleInput.addEventListener("keydown", ev => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    findBook();
  }
});

// ---------- Book Club: chat + shelf updates in one live stream ----------
const feedEl = document.getElementById("feed");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const FEED_PAGE = 100;
let feedItems = [];     // oldest first
let hasOlder = false;   // more history available?
let feedChannel = null; // live connection

function readerName(id) {
  const r = READERS.find(x => x.id === id);
  return r ? r.name : id;
}

function formatTime(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + time;
}

// Text for shelf updates (written by the database in the next step)
function noteText(item) {
  const name = readerName(item.reader);
  const title = item.entry_title || "a series";
  switch (item.kind) {
    case "added": return `📚 ${name} added ${title}`;
    case "rating": return `⭐ ${name} rated ${title} ${item.detail} stars`;
    case "progress": {
      const [cur, total] = String(item.detail || "").split("/");
      return `🔖 ${name} is on chapter ${cur}${total ? ` of ${total}` : ""} of ${title}`;
    }
    case "status":
      switch (item.detail) {
        case "reading": return `📖 ${name} started reading ${title}`;
        case "on_hold": return `⏸️ ${name} put ${title} on hold`;
        case "finished": return `🎉 ${name} finished ${title}`;
        case "plan": return `📝 ${name} wants to read ${title}`;
        case "dropped": return `🚫 ${name} dropped ${title}`;
      }
      return `${name} updated ${title}`;
    default: return `${name} updated ${title}`;
  }
}

function feedMessage(text) {
  feedEl.innerHTML = "";
  feedEl.appendChild(make("p", "feed-empty", text));
}

function renderFeed(forceBottom) {
  const nearBottom = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 80;
  feedEl.innerHTML = "";

  if (hasOlder) {
    const older = make("button", "small-btn load-older", "Load older");
    older.type = "button";
    older.addEventListener("click", () => loadOlder(older));
    feedEl.appendChild(older);
  }
  if (feedItems.length === 0) {
    feedEl.appendChild(make("p", "feed-empty", "No messages yet. Say hi! 👋"));
  }

  for (const item of feedItems) {
    if (item.kind === "message") {
      const msg = make("div", "msg" + (item.reader === myReader ? " mine" : ""));
      const meta = make("div", "msg-meta");
      meta.appendChild(make("strong", null, readerName(item.reader)));
      meta.appendChild(document.createTextNode(" · " + formatTime(item.created_at)));
      msg.append(meta, make("div", "msg-body", item.body));
      feedEl.appendChild(msg);
    } else {
      const note = make("div", "note", noteText(item));
      const t = make("time", null, formatTime(item.created_at));
      t.dateTime = item.created_at;
      note.appendChild(t);
      feedEl.appendChild(note);
    }
  }

  if (forceBottom || nearBottom) feedEl.scrollTop = feedEl.scrollHeight;
}

function byTime(a, b) {
  return new Date(a.created_at) - new Date(b.created_at);
}

function upsertFeedItem(item) {
  const i = feedItems.findIndex(x => x.id === item.id);
  if (i >= 0) feedItems[i] = item;
  else feedItems.push(item);
  feedItems.sort(byTime);
}

async function loadFeed() {
  feedMessage("Loading chat…");
  const { data, error } = await db
    .from("club_feed").select("*")
    .order("created_at", { ascending: false }).limit(FEED_PAGE);
  if (error) {
    console.error(error);
    feedMessage(/club_feed/.test(error.message || "")
      ? "The chat needs a database update: run supabase/chat.sql in the Supabase SQL Editor, then refresh."
      : "Couldn't load the chat. Try refreshing the page.");
    return;
  }
  feedItems = data.reverse();
  hasOlder = data.length === FEED_PAGE;
  renderFeed(true);
  subscribeFeed();
}

async function loadOlder(button) {
  if (!feedItems.length) return;
  button.disabled = true;
  const { data, error } = await db
    .from("club_feed").select("*")
    .lt("created_at", feedItems[0].created_at)
    .order("created_at", { ascending: false }).limit(FEED_PAGE);
  if (error) {
    button.disabled = false;
    alert("Couldn't load older messages. Try again.");
    return;
  }
  // Keep your place while older messages appear above
  const fromBottom = feedEl.scrollHeight - feedEl.scrollTop;
  for (const item of data) upsertFeedItem(item);
  hasOlder = data.length === FEED_PAGE;
  renderFeed(false);
  feedEl.scrollTop = feedEl.scrollHeight - fromBottom;
}

// Live: new messages/updates from anyone appear instantly
function subscribeFeed() {
  if (feedChannel) return;
  feedChannel = db
    .channel("club-feed")
    .on("postgres_changes", { event: "*", schema: "public", table: "club_feed" }, payload => {
      if (payload.eventType === "DELETE") return;
      upsertFeedItem(payload.new);
      renderFeed(payload.new.reader === myReader);
    })
    .subscribe();
}

// Live shelves: when anyone changes an entry, reload the shelves
let shelvesChannel = null;
let shelvesReloadTimer = null;

function subscribeShelves() {
  if (shelvesChannel) return;
  shelvesChannel = db
    .channel("shelves")
    .on("postgres_changes", { event: "*", schema: "public", table: "entries" }, () => {
      // Several changes can arrive at once; wait a moment and reload once
      clearTimeout(shelvesReloadTimer);
      shelvesReloadTimer = setTimeout(async () => {
        if (myReader && (await loadEntries())) render();
      }, 300);
    })
    .subscribe();
}

function stopFeed() {
  if (feedChannel) db.removeChannel(feedChannel);
  if (shelvesChannel) db.removeChannel(shelvesChannel);
  clearTimeout(shelvesReloadTimer);
  feedChannel = null;
  shelvesChannel = null;
  feedItems = [];
  hasOlder = false;
}

chatForm.addEventListener("submit", async ev => {
  ev.preventDefault();
  const body = chatInput.value.trim();
  if (!body) return;
  chatSend.disabled = true;
  const { data, error } = await db
    .from("club_feed").insert({ reader: myReader, kind: "message", body })
    .select().single();
  chatSend.disabled = false;
  if (error) {
    console.error(error);
    alert("Couldn't send that message.\n\nDetails: " + (error.message || ""));
    return;
  }
  chatInput.value = "";
  upsertFeedItem(data);
  renderFeed(true);
  chatInput.focus();
});

// Enter sends; Shift+Enter makes a new line. (isComposing: don't send mid-way through typing Korean etc.)
chatInput.addEventListener("keydown", ev => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    chatForm.requestSubmit();
  }
});

// ---------- Start ----------
if (db) {
  db.auth.getSession().then(({ data: { session } }) => {
    if (session) enterApp();
    else showLogin();
  });
}
