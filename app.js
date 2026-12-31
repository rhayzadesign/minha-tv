(() => {
  "use strict";

  const STORAGE_KEY = "minha-tv-library-v1";
  const categories = {
    live: "TV ao vivo",
    movies: "Filmes",
    series: "Séries",
    kids: "Infantil",
    sports: "Esportes",
    news: "Notícias",
  };
  const categoryIcons = {
    live: "◉",
    movies: "▣",
    series: "▤",
    kids: "✦",
    sports: "◎",
    news: "▰",
  };

  const elements = {
    contentGrid: document.querySelector("#content-grid"),
    totalCount: document.querySelector("#total-count"),
    categoryGrid: document.querySelector("#category-grid"),
    search: document.querySelector("#search-input"),
    sort: document.querySelector("#sort-select"),
    modal: document.querySelector("#content-modal"),
    form: document.querySelector("#content-form"),
    formError: document.querySelector("#form-error"),
    modalTitle: document.querySelector("#modal-title"),
    contentId: document.querySelector("#content-id"),
    contentTitle: document.querySelector("#content-title"),
    contentUrl: document.querySelector("#content-url"),
    contentCategory: document.querySelector("#content-category"),
    contentType: document.querySelector("#content-type"),
    saveButton: document.querySelector("#save-content"),
    playerModal: document.querySelector("#player-modal"),
    player: document.querySelector("#video-player"),
    playerTitle: document.querySelector("#player-title"),
    playerNote: document.querySelector("#player-note"),
    toast: document.querySelector("#toast"),
    sidebar: document.querySelector("#sidebar"),
    menuToggle: document.querySelector("#menu-toggle"),
    currentSection: document.querySelector("#current-section"),
  };

  let items = loadItems();
  let activeCategory = "all";
  let toastTimer;

  function isValidItem(item) {
    if (!item || typeof item !== "object") return false;
    if (typeof item.id !== "string" || typeof item.title !== "string") return false;
    if (typeof item.url !== "string" || !Object.hasOwn(categories, item.category)) return false;
    if (item.type !== "video" && item.type !== "link") return false;
    try {
      return ["http:", "https:"].includes(new URL(item.url).protocol);
    } catch {
      return false;
    }
  }

  function loadItems() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error("O formato salvo não é uma lista.");
      return parsed.filter(isValidItem);
    } catch (error) {
      console.error("Não foi possível carregar a biblioteca local.", error);
      window.setTimeout(() => showToast("Não foi possível ler a biblioteca salva neste navegador."), 0);
      return [];
    }
  }

  function saveItems(nextItems) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextItems));
      items = nextItems;
      render();
      return true;
    } catch (error) {
      console.error("Não foi possível salvar a biblioteca local.", error);
      showToast("Não foi possível salvar. Verifique o espaço disponível ou as permissões do navegador.");
      return false;
    }
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => elements.toast.classList.remove("is-visible"), 3600);
  }

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function visibleItems() {
    const query = elements.search.value.trim().toLocaleLowerCase("pt-BR");
    const result = items.filter((item) => {
      const matchesCategory = activeCategory === "all" || item.category === activeCategory;
      const matchesSearch = !query || item.title.toLocaleLowerCase("pt-BR").includes(query);
      return matchesCategory && matchesSearch;
    });
    if (elements.sort.value === "title") {
      result.sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
    } else {
      result.sort((a, b) => b.createdAt - a.createdAt);
    }
    return result;
  }

  function renderCounts() {
    elements.totalCount.textContent = String(items.length);
    for (const [category, label] of Object.entries(categories)) {
      const count = items.filter((item) => item.category === category).length;
      const output = document.querySelector(`[data-count="${category}"]`);
      if (output) output.textContent = `${count} ${count === 1 ? "conteúdo" : "conteúdos"}`;
      const categoryButton = document.querySelector(`.nav-item[data-category="${category}"]`);
      if (categoryButton) categoryButton.setAttribute("aria-label", `${label}, ${count} ${count === 1 ? "conteúdo" : "conteúdos"}`);
    }
  }

  function makeEmptyState() {
    const empty = createElement("div", "empty-state");
    const icon = createElement("span", "empty-icon", elements.search.value || activeCategory !== "all" ? "⌕" : "＋");
    icon.setAttribute("aria-hidden", "true");
    const heading = createElement("h3");
    const text = createElement("p");
    const addButton = createElement("button", "button button-primary", "＋ Adicionar conteúdo");
    addButton.type = "button";
    addButton.addEventListener("click", () => openForm());

    if (elements.search.value.trim()) {
      heading.textContent = "Nenhum resultado encontrado";
      text.textContent = "Tente outro termo ou escolha uma categoria diferente.";
      addButton.hidden = true;
    } else if (activeCategory !== "all") {
      heading.textContent = "Ainda não há conteúdos nesta categoria";
      text.textContent = "Adicione um link autorizado para começar sua coleção por aqui.";
    } else {
      heading.textContent = "Sua biblioteca começa aqui";
      text.textContent = "Adicione links de conteúdos que você tem autorização para acessar. Nada é incluído sem você cadastrar.";
    }

    empty.append(icon, heading, text, addButton);
    return empty;
  }

  function makeCard(item) {
    const article = createElement("article", "content-card");
    const art = createElement("div", `card-art category-art-${item.category}`);
    const artIcon = createElement("span", "card-art-icon", categoryIcons[item.category]);
    artIcon.setAttribute("aria-hidden", "true");
    art.append(artIcon);

    const playButton = createElement("button", "card-play", item.type === "video" ? "▶" : "↗");
    playButton.type = "button";
    playButton.setAttribute("aria-label", item.type === "video" ? `Reproduzir ${item.title}` : `Abrir ${item.title}`);
    playButton.addEventListener("click", () => openItem(item));
    art.append(playButton);

    const body = createElement("div", "card-body");
    const category = createElement("div", "card-category");
    category.append(createElement("span", "card-category-dot"), document.createTextNode(categories[item.category]));
    const title = createElement("h3", "card-title", item.title);
    title.title = item.title;

    const actions = createElement("div", "card-actions");
    actions.append(createElement("span", "card-type", item.type === "video" ? "Vídeo / transmissão" : "Link externo"));
    const actionButtons = createElement("div", "card-action-buttons");
    const editButton = createElement("button", "card-action", "✎");
    editButton.type = "button";
    editButton.setAttribute("aria-label", `Editar ${item.title}`);
    editButton.addEventListener("click", () => openForm(item));
    const deleteButton = createElement("button", "card-action", "×");
    deleteButton.type = "button";
    deleteButton.setAttribute("aria-label", `Excluir ${item.title}`);
    deleteButton.addEventListener("click", () => deleteItem(item));
    actionButtons.append(editButton, deleteButton);
    actions.append(actionButtons);
    body.append(category, title, actions);
    article.append(art, body);
    return article;
  }

  function render() {
    renderCounts();
    elements.contentGrid.replaceChildren();
    const filtered = visibleItems();
    if (!filtered.length) {
      elements.contentGrid.append(makeEmptyState());
      return;
    }
    elements.contentGrid.append(...filtered.map(makeCard));
  }

  function setCategory(category) {
    if (category !== "all" && !Object.hasOwn(categories, category)) return;
    activeCategory = category;
    document.querySelectorAll("[data-category]").forEach((button) => {
      const selected = button.dataset.category === category;
      if (button.classList.contains("nav-item") || button.classList.contains("filter-chip")) {
        button.classList.toggle("is-active", selected && button.classList.contains("nav-item"));
        button.classList.toggle("is-selected", selected && button.classList.contains("filter-chip"));
        button.setAttribute("aria-pressed", String(selected));
      }
    });
    const selectedNav = document.querySelector(`.nav-item[data-category="${category}"]`);
    elements.currentSection.textContent = selectedNav ? selectedNav.textContent.trim() : "Início";
    elements.sidebar.classList.remove("is-open");
    elements.menuToggle.setAttribute("aria-expanded", "false");
    render();
  }

  function openForm(item) {
    elements.form.reset();
    elements.formError.textContent = "";
    elements.contentId.value = item ? item.id : "";
    elements.modalTitle.textContent = item ? "Editar conteúdo" : "Adicionar conteúdo";
    elements.saveButton.textContent = item ? "Salvar alterações" : "Salvar conteúdo";
    if (item) {
      elements.contentTitle.value = item.title;
      elements.contentUrl.value = item.url;
      elements.contentCategory.value = item.category;
      elements.contentType.value = item.type;
    }
    elements.modal.hidden = false;
    document.body.style.overflow = "hidden";
    elements.contentTitle.focus();
  }

  function closeForm() {
    elements.modal.hidden = true;
    document.body.style.overflow = "";
  }

  function deleteItem(item) {
    if (!window.confirm(`Excluir "${item.title}" da sua biblioteca?`)) return;
    if (saveItems(items.filter((saved) => saved.id !== item.id))) showToast("Conteúdo removido da sua biblioteca.");
  }

  function openItem(item) {
    if (item.type === "link") {
      const anchor = document.createElement("a");
      anchor.href = item.url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      return;
    }

    elements.player.pause();
    elements.player.removeAttribute("src");
    elements.player.load();
    elements.playerTitle.textContent = item.title;
    elements.playerNote.textContent = item.url.toLowerCase().includes(".m3u8")
      ? "A reprodução M3U8 depende do suporte HLS nativo do seu navegador e da disponibilidade do link."
      : "A reprodução depende do formato do link e do suporte do seu navegador.";
    elements.player.src = item.url;
    elements.playerModal.hidden = false;
    document.body.style.overflow = "hidden";
    elements.player.load();
    const playRequest = elements.player.play();
    if (playRequest && typeof playRequest.catch === "function") {
      playRequest.catch(() => showToast("Não foi possível iniciar a reprodução. Verifique se o link é direto e compatível."));
    }
  }

  function closePlayer() {
    elements.player.pause();
    elements.player.removeAttribute("src");
    elements.player.load();
    elements.playerModal.hidden = true;
    document.body.style.overflow = "";
  }

  elements.form.addEventListener("submit", (event) => {
    event.preventDefault();
    elements.formError.textContent = "";
    const title = elements.contentTitle.value.trim();
    const urlText = elements.contentUrl.value.trim();
    let url;
    try {
      url = new URL(urlText);
    } catch {
      elements.formError.textContent = "Informe um endereço completo, começando com https:// ou http://.";
      return;
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      elements.formError.textContent = "Por segurança, use somente endereços HTTP ou HTTPS.";
      return;
    }

    const id = elements.contentId.value || (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const existing = items.find((item) => item.id === id);
    const item = {
      id,
      title,
      url: url.href,
      category: elements.contentCategory.value,
      type: elements.contentType.value,
      createdAt: existing ? existing.createdAt : Date.now(),
    };
    if (!isValidItem(item)) {
      elements.formError.textContent = "Confira os dados e tente novamente.";
      return;
    }

    const nextItems = existing
      ? items.map((saved) => saved.id === id ? item : saved)
      : [...items, item];
    if (saveItems(nextItems)) {
      closeForm();
      showToast(existing ? "Alterações salvas." : "Conteúdo adicionado à sua biblioteca.");
    }
  });

  document.querySelectorAll("[data-category]").forEach((button) => {
    button.addEventListener("click", () => setCategory(button.dataset.category));
  });
  document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeForm));
  document.querySelectorAll("[data-close-player]").forEach((button) => button.addEventListener("click", closePlayer));
  document.querySelectorAll("#add-content-top, #add-content-hero").forEach((button) => button.addEventListener("click", () => openForm()));
  elements.search.addEventListener("input", render);
  elements.sort.addEventListener("change", render);
  elements.modal.addEventListener("click", (event) => {
    if (event.target === elements.modal) closeForm();
  });
  elements.playerModal.addEventListener("click", (event) => {
    if (event.target === elements.playerModal) closePlayer();
  });
  elements.player.addEventListener("error", () => showToast("O navegador não conseguiu reproduzir este link. Ele pode estar indisponível ou exigir suporte HLS."));
  elements.menuToggle.addEventListener("click", () => {
    const isOpen = elements.sidebar.classList.toggle("is-open");
    elements.menuToggle.setAttribute("aria-expanded", String(isOpen));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!elements.playerModal.hidden) closePlayer();
      else if (!elements.modal.hidden) closeForm();
      elements.sidebar.classList.remove("is-open");
      elements.menuToggle.setAttribute("aria-expanded", "false");
    }
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      elements.search.focus();
    }
  });

  render();
})();
